// The ripping tracker: a hand-kept list of discs to buy, rip, and check again.
// Pure helpers shared by the Tracker page and the server (validation, matching, filters, CSV). No I/O.
import { optionalBarcode } from './barcode'
import { findDuplicates, normalizeTitle, parseFolderName, type LibraryEntry } from './media'

/** In the order they're shown: the work left first, finished last. */
export const TRACKER_STATUSES = ['to_rip', 'attention', 'wanted', 'done'] as const
export type TrackerStatus = (typeof TRACKER_STATUSES)[number]

export const STATUS_LABEL: Record<TrackerStatus, string> = {
  to_rip: 'To rip',
  attention: 'Needs attention',
  wanted: 'Want to buy',
  done: 'Ripped',
}

export const TRACKER_KINDS = ['movie', 'tv'] as const
export type TrackerKind = (typeof TRACKER_KINDS)[number]

export const TRACKER_FORMATS = ['', 'dvd', 'bluray', 'uhd'] as const
export type TrackerFormat = (typeof TRACKER_FORMATS)[number]

export const FORMAT_LABEL: Record<TrackerFormat, string> = { '': '—', dvd: 'DVD', bluray: 'Blu-ray', uhd: '4K UHD' }

/** Offered while typing what needs attention; any text is allowed. */
export const COMMON_ISSUES = [
  'Bonus features not detected',
  'Some bonus features missing',
  'Episodes missing or out of order',
  'Read errors (disc damaged or dirty)',
  'Wrong title or edition identified',
]

export type TrackerItem = {
  id: number
  kind: TrackerKind
  title: string
  year: string
  /** Season, volume or edition, e.g. "Season 2" or "Extended Edition". Tells apart rows for the same title. */
  edition: string
  format: TrackerFormat
  status: TrackerStatus
  /** What needs attention. Required for status "attention", always empty otherwise. */
  issue: string
  notes: string
  /** The barcode on the case (UPC or EAN), when the disc was added by scanning it. Empty otherwise. */
  upc: string
  createdAt: string
  updatedAt: string
}

export type TrackerInput = Pick<TrackerItem, 'kind' | 'title' | 'year' | 'edition' | 'format' | 'status' | 'issue' | 'notes' | 'upc'>

export const LIMITS = { title: 200, edition: 100, issue: 500, notes: 1000 } as const

const oneOf = <T extends string>(allowed: readonly T[], value: unknown, what: string): T => {
  if (typeof value === 'string' && (allowed as readonly string[]).includes(value)) return value as T
  throw new Error(`Unknown ${what}: ${JSON.stringify(value)}`)
}

const text = (value: unknown, what: string, max: number, multiline = false) => {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') throw new Error(`${what} must be text.`)
  const t = multiline ? value.replace(/\r\n?/g, '\n').trim() : value.replace(/\s+/g, ' ').trim()
  if (t.length > max) throw new Error(`${what} is too long (at most ${max} characters).`)
  return t
}

/**
 * Check and tidy one row coming from the browser. Throws an Error with a message for the user.
 * The issue is cleared for any status but "attention": fixing a rip (marking it Ripped) resolves it.
 */
export function cleanTrackerInput(raw: unknown): TrackerInput {
  if (!raw || typeof raw !== 'object') throw new Error('Expected a title to add.')
  const r = raw as Record<string, unknown>
  const title = text(r.title, 'Title', LIMITS.title)
  if (!title) throw new Error('Title is required.')
  const year = text(r.year, 'Year', 20)
  if (year && !(/^\d{4}$/.test(year) && Number(year) >= 1870 && Number(year) <= 2100)) throw new Error(`Year should be four digits, like 1995 (got "${year}").`)
  const status = oneOf(TRACKER_STATUSES, r.status ?? 'to_rip', 'status')
  const issue = status === 'attention' ? text(r.issue, 'What needs attention', LIMITS.issue) : ''
  if (status === 'attention' && !issue) throw new Error(`Say what needs attention on ${title}, e.g. "Bonus features not detected".`)
  return {
    kind: oneOf(TRACKER_KINDS, r.kind ?? 'movie', 'type'),
    title,
    year,
    edition: text(r.edition, 'Season or edition', LIMITS.edition),
    format: oneOf(TRACKER_FORMATS, r.format ?? '', 'format'),
    status,
    issue,
    notes: text(r.notes, 'Notes', LIMITS.notes, true),
    upc: optionalBarcode(r.upc),
  }
}

/**
 * Whether two rows are the same disc: same type, title and season/edition (ignoring case, accents,
 * punctuation and a leading "The"), and the same year when both have one.
 */
export function sameDisc(a: Pick<TrackerInput, 'kind' | 'title' | 'year' | 'edition'>, b: Pick<TrackerInput, 'kind' | 'title' | 'year' | 'edition'>) {
  return (
    a.kind === b.kind &&
    normalizeTitle(a.title) === normalizeTitle(b.title) &&
    normalizeTitle(a.edition) === normalizeTitle(b.edition) &&
    (!a.year || !b.year || a.year === b.year)
  )
}

/** "Heat (1995)", "The Office · Season 3" */
export function displayName(item: Pick<TrackerInput, 'title' | 'year' | 'edition'>) {
  return `${item.title}${item.year ? ` (${item.year})` : ''}${item.edition ? ` · ${item.edition}` : ''}`
}

/**
 * Titles pasted one per line: "Heat (1995)", "Heat", or "Heat<tab>1995" copied from a spreadsheet.
 * List bullets ("- ", "* ", "• ") are dropped. Blank lines are skipped.
 */
export function parseBulkTitles(textBlock: string): { title: string; year: string }[] {
  const out: { title: string; year: string }[] = []
  for (const raw of textBlock.split(/\r?\n/)) {
    const line = raw.replace(/^\s*(?:[-*•]\s+)/, '').trim()
    if (!line) continue
    const cells = line.split('\t').map((c) => c.trim())
    if (cells.length > 1 && /^\d{4}$/.test(cells[1])) {
      out.push({ title: cells[0], year: cells[1] })
      continue
    }
    const { title, year } = parseFolderName(cells[0])
    if (title) out.push({ title, year })
  }
  return out
}

export type TrackerSummary = {
  total: number
  counts: Record<TrackerStatus, number>
  /** Discs on hand: to rip, needing attention, or ripped. */
  owned: number
  /** Share of owned discs that are ripped with nothing left to fix, 0-100 (rounded down). */
  percentDone: number
}

export function trackerSummary(items: Pick<TrackerItem, 'status'>[]): TrackerSummary {
  const counts = Object.fromEntries(TRACKER_STATUSES.map((s) => [s, 0])) as Record<TrackerStatus, number>
  for (const i of items) counts[i.status]++
  const owned = counts.to_rip + counts.attention + counts.done
  return { total: items.length, counts, owned, percentDone: owned ? Math.floor((counts.done / owned) * 100) : 0 }
}

export type TrackerFilter = { status: TrackerStatus | 'all'; kind: TrackerKind | 'all'; q: string }
export type TrackerSort = 'title' | 'updated'

/** Rows matching the filter, sorted by title (ignoring a leading "The"), or most recently changed first. */
export function filterTracker<T extends TrackerItem>(items: T[], filter: TrackerFilter, sort: TrackerSort = 'title'): T[] {
  const q = normalizeTitle(filter.q)
  const rows = items.filter((i) => {
    if (filter.status !== 'all' && i.status !== filter.status) return false
    if (filter.kind !== 'all' && i.kind !== filter.kind) return false
    return !q || normalizeTitle([i.title, i.year, i.edition, i.issue, i.notes, i.upc].join(' ')).includes(q)
  })
  return rows.sort(sort === 'updated' ? byUpdated : byTitle)
}

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })

function byTitle(a: TrackerItem, b: TrackerItem) {
  return (
    collator.compare(normalizeTitle(a.title), normalizeTitle(b.title)) ||
    collator.compare(a.year, b.year) ||
    collator.compare(a.edition, b.edition) ||
    a.id - b.id
  )
}

function byUpdated(a: TrackerItem, b: TrackerItem) {
  return b.updatedAt.localeCompare(a.updatedAt) || b.id - a.id
}

/**
 * What's in the movie and TV libraries, for the "In library" column: movies with a video file, and shows
 * with the seasons that have episodes. A share that couldn't be read is null, with the reason in problems.
 */
export type LibraryIndex = {
  movies: LibraryEntry[] | null
  shows: (LibraryEntry & { seasons: number[] })[] | null
  problems: string[]
}

export type LibraryMatch = { state: 'in'; folder: string } | { state: 'out' } | { state: 'unknown' }

/**
 * Season numbers a season or edition names: "Season 2" -> [2], "S03" -> [3], "Series 4" -> [4],
 * "Seasons 1-3" -> [1, 2, 3], "Seasons 1 & 3" -> [1, 3]. Anything else ("Book 1", "Complete series") -> [].
 */
export function editionSeasons(edition: string): number[] {
  const m = edition.match(/\b(?:seasons?|series|s(?=\s*\d))\s*(\d[\d\s,&\-–—]*(?:(?:and|to|through)\s*\d[\d\s,&\-–—]*)*)/i)
  if (!m) return []
  const out = new Set<number>()
  const spec = m[1].replace(/\b(?:to|through)\b/gi, '-').replace(/\band\b/gi, ',').replace(/&/g, ',')
  for (const part of spec.split(',')) {
    const r = part.match(/^\s*(\d{1,3})\s*(?:[-–—]\s*(\d{1,3}))?\s*$/)
    if (!r) continue
    const first = Number(r[1])
    const last = r[2] ? Number(r[2]) : first
    for (let n = first; n <= last && n - first < 100; n++) out.add(n)
  }
  return [...out].sort((a, b) => a - b)
}

/**
 * A function that says whether a row is already in the library. Movies match by title and year (a missing
 * year matches any), like the duplicate check when reviewing a rip. TV matches by title only, since a show's
 * folder year is when it started, and needs every season the row names to have episodes.
 */
export function libraryLookup(index: LibraryIndex) {
  const byTitle = <T extends LibraryEntry>(entries: T[] | null) => {
    if (!entries) return null
    const map = new Map<string, T[]>()
    for (const e of entries) {
      const key = normalizeTitle(e.title)
      const list = map.get(key)
      if (list) list.push(e)
      else map.set(key, [e])
    }
    return map
  }
  const movies = byTitle(index.movies)
  const shows = byTitle(index.shows)
  return (item: Pick<TrackerItem, 'kind' | 'title' | 'year' | 'edition'>): LibraryMatch => {
    if (item.kind === 'movie') {
      if (!movies) return { state: 'unknown' }
      const [found] = findDuplicates(movies.get(normalizeTitle(item.title)) ?? [], { title: item.title, year: item.year, tmdbId: null })
      return found ? { state: 'in', folder: found.name } : { state: 'out' }
    }
    if (!shows) return { state: 'unknown' }
    const want = editionSeasons(item.edition)
    const found = (shows.get(normalizeTitle(item.title)) ?? []).find((s) => s.seasons.length > 0 && want.every((n) => s.seasons.includes(n)))
    return found ? { state: 'in', folder: found.name } : { state: 'out' }
  }
}

/** A cell for CSV: quoted when needed, and never read as a formula by a spreadsheet app. */
function csvCell(value: string) {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

/** The list as CSV (for a spreadsheet app or a backup), with readable labels. */
export function trackerCsv(items: TrackerItem[]) {
  const header = ['Title', 'Year', 'Type', 'Season or edition', 'Format', 'Status', 'Needs attention', 'Notes', 'Barcode', 'Added', 'Last changed']
  const rows = items.map((i) => [
    i.title,
    i.year,
    i.kind === 'tv' ? 'TV' : 'Movie',
    i.edition,
    i.format ? FORMAT_LABEL[i.format] : '',
    STATUS_LABEL[i.status],
    i.issue,
    i.notes,
    i.upc,
    i.createdAt,
    i.updatedAt,
  ])
  return [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n'
}
