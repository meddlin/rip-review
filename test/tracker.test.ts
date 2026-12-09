import { describe, expect, it } from 'vitest'
import {
  LIMITS,
  cleanTrackerInput,
  displayName,
  editionSeasons,
  filterTracker,
  libraryLookup,
  parseBulkTitles,
  sameDisc,
  trackerCsv,
  trackerSummary,
  type LibraryIndex,
  type TrackerItem,
} from '../src/lib/tracker'

const item = (over: Partial<TrackerItem> = {}): TrackerItem => ({
  id: 1,
  kind: 'movie',
  title: 'Heat',
  year: '1995',
  edition: '',
  format: 'bluray',
  status: 'to_rip',
  issue: '',
  notes: '',
  upc: '',
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
  ...over,
})

describe('cleanTrackerInput', () => {
  it('fills in defaults and tidies whitespace', () => {
    expect(cleanTrackerInput({ title: '  The   Polar Express ', year: ' 2004 ' })).toEqual({
      kind: 'movie',
      title: 'The Polar Express',
      year: '2004',
      edition: '',
      format: '',
      status: 'to_rip',
      issue: '',
      notes: '',
      upc: '',
    })
  })

  it('keeps a valid barcode and rejects one with a wrong check digit', () => {
    expect(cleanTrackerInput({ title: 'Heat', upc: ' 786936889246 ' }).upc).toBe('786936889246')
    expect(cleanTrackerInput({ title: 'Heat', upc: '' }).upc).toBe('')
    expect(cleanTrackerInput({ title: 'Heat', upc: null }).upc).toBe('')
    expect(() => cleanTrackerInput({ title: 'Heat', upc: '786936889247' })).toThrow("isn't a valid barcode")
    expect(() => cleanTrackerInput({ title: 'Heat', upc: 786936889246 })).toThrow('Barcode must be text.')
  })

  it('keeps line breaks in notes but not in other fields', () => {
    const r = cleanTrackerInput({ title: 'Heat', edition: 'Director’s\nDefinitive Edition', notes: ' Disc 2 scratched\r\nBorrowed ' })
    expect(r.edition).toBe('Director’s Definitive Edition')
    expect(r.notes).toBe('Disc 2 scratched\nBorrowed')
  })

  it('requires a title', () => {
    for (const title of [undefined, '', '   ']) expect(() => cleanTrackerInput({ title }), String(title)).toThrow('Title is required.')
  })

  it('rejects input that is not an object', () => {
    for (const raw of [null, undefined, 'Heat', 42]) expect(() => cleanTrackerInput(raw)).toThrow('Expected a title to add.')
  })

  it('accepts a blank year or four digits in a sensible range', () => {
    expect(cleanTrackerInput({ title: 'A', year: '' }).year).toBe('')
    expect(cleanTrackerInput({ title: 'A', year: '1927' }).year).toBe('1927')
    for (const year of ['95', '19955', 'abcd', '1066', '2525', '1995.0']) {
      expect(() => cleanTrackerInput({ title: 'A', year }), year).toThrow('Year should be four digits')
    }
  })

  it('rejects unknown types, statuses and formats', () => {
    expect(() => cleanTrackerInput({ title: 'A', kind: 'music' })).toThrow('Unknown type: "music"')
    expect(() => cleanTrackerInput({ title: 'A', status: 'lost' })).toThrow('Unknown status: "lost"')
    expect(() => cleanTrackerInput({ title: 'A', format: 'laserdisc' })).toThrow('Unknown format: "laserdisc"')
    expect(() => cleanTrackerInput({ title: 'A', status: 7 })).toThrow('Unknown status: 7')
  })

  it('rejects fields that are not text', () => {
    expect(() => cleanTrackerInput({ title: ['Heat'] })).toThrow('Title must be text.')
    expect(() => cleanTrackerInput({ title: 'Heat', notes: { a: 1 } })).toThrow('Notes must be text.')
  })

  it('limits the length of each field', () => {
    expect(cleanTrackerInput({ title: 'x'.repeat(LIMITS.title) }).title).toHaveLength(LIMITS.title)
    expect(() => cleanTrackerInput({ title: 'x'.repeat(LIMITS.title + 1) })).toThrow(`Title is too long (at most ${LIMITS.title} characters).`)
    expect(() => cleanTrackerInput({ title: 'A', edition: 'x'.repeat(LIMITS.edition + 1) })).toThrow('Season or edition is too long')
    expect(() => cleanTrackerInput({ title: 'A', notes: 'x'.repeat(LIMITS.notes + 1) })).toThrow('Notes is too long')
    expect(() => cleanTrackerInput({ title: 'A', status: 'attention', issue: 'x'.repeat(LIMITS.issue + 1) })).toThrow('What needs attention is too long')
  })

  it('needs a reason for Needs attention', () => {
    expect(() => cleanTrackerInput({ title: 'The Polar Express', status: 'attention' })).toThrow('Say what needs attention on The Polar Express')
    expect(() => cleanTrackerInput({ title: 'The Polar Express', status: 'attention', issue: '  ' })).toThrow('Say what needs attention')
    expect(cleanTrackerInput({ title: 'The Polar Express', status: 'attention', issue: ' Bonus features not detected ' }).issue).toBe('Bonus features not detected')
  })

  it('drops the reason for any other status (the problem is resolved)', () => {
    for (const status of ['to_rip', 'wanted', 'done']) {
      expect(cleanTrackerInput({ title: 'The Polar Express', status, issue: 'Bonus features not detected' }).issue, status).toBe('')
    }
  })

  it('ignores fields it does not know', () => {
    const r = cleanTrackerInput({ title: 'Heat', id: 99, createdAt: 'x', status: 'done', evil: '<script>' })
    expect(Object.keys(r).sort()).toEqual(['edition', 'format', 'issue', 'kind', 'notes', 'status', 'title', 'upc', 'year'])
  })
})

describe('sameDisc', () => {
  const heat = { kind: 'movie' as const, title: 'Heat', year: '1995', edition: '' }

  it('ignores case, punctuation, accents and a leading article', () => {
    expect(sameDisc({ ...heat, title: 'The Polar Express' }, { ...heat, title: 'polar express' })).toBe(true)
    expect(sameDisc({ ...heat, title: 'Amélie' }, { ...heat, title: 'Amelie' })).toBe(true)
    expect(sameDisc({ ...heat, title: 'Spider-Man: No Way Home' }, { ...heat, title: 'Spider Man No Way Home' })).toBe(true)
  })

  it('treats a missing year as matching any year', () => {
    expect(sameDisc(heat, { ...heat, year: '' })).toBe(true)
    expect(sameDisc({ ...heat, title: 'The Thing', year: '1951' }, { ...heat, title: 'The Thing', year: '1982' })).toBe(false)
  })

  it('tells apart seasons, editions and types', () => {
    const office = { kind: 'tv' as const, title: 'The Office', year: '2005', edition: 'Season 1' }
    expect(sameDisc(office, { ...office, edition: 'Season 2' })).toBe(false)
    expect(sameDisc(office, { ...office, edition: 'season 1' })).toBe(true)
    expect(sameDisc(office, { ...office, kind: 'movie' })).toBe(false)
    expect(sameDisc(heat, { ...heat, edition: '4K' })).toBe(false)
  })
})

describe('displayName', () => {
  it('adds the year and season or edition when there is one', () => {
    expect(displayName({ title: 'Heat', year: '1995', edition: '' })).toBe('Heat (1995)')
    expect(displayName({ title: 'The Office', year: '', edition: 'Season 3' })).toBe('The Office · Season 3')
    expect(displayName({ title: 'Paddington 2', year: '', edition: '' })).toBe('Paddington 2')
  })
})

describe('parseBulkTitles', () => {
  it('reads "Title (Year)", bare titles and spreadsheet columns', () => {
    const pasted = ['Heat (1995)', '', '  Paddington 2  ', 'The Polar Express\t2004', 'Blade Runner 2049\t2017\tBlu-ray', 'Fargo\tTBD', '   '].join('\n')
    expect(parseBulkTitles(pasted)).toEqual([
      { title: 'Heat', year: '1995' },
      { title: 'Paddington 2', year: '' },
      { title: 'The Polar Express', year: '2004' },
      { title: 'Blade Runner 2049', year: '2017' },
      { title: 'Fargo', year: '' },
    ])
  })

  it('drops list bullets and handles Windows line endings', () => {
    expect(parseBulkTitles('- Heat (1995)\r\n* Up\r\n• Coco (2017)\r\n-Ish')).toEqual([
      { title: 'Heat', year: '1995' },
      { title: 'Up', year: '' },
      { title: 'Coco', year: '2017' },
      { title: '-Ish', year: '' },
    ])
  })

  it('keeps numbers that are part of the title', () => {
    expect(parseBulkTitles('2001: A Space Odyssey (1968)\n1917\n')).toEqual([
      { title: '2001: A Space Odyssey', year: '1968' },
      { title: '1917', year: '' },
    ])
  })

  it('returns nothing for blank input', () => {
    expect(parseBulkTitles('')).toEqual([])
    expect(parseBulkTitles('\n \n\t\n')).toEqual([])
  })
})

describe('trackerSummary', () => {
  it('counts each status and the share of owned discs that are done', () => {
    const items = [
      ...Array.from({ length: 3 }, () => item({ status: 'done' })),
      item({ status: 'attention' }),
      ...Array.from({ length: 3 }, () => item({ status: 'to_rip' })),
      item({ status: 'wanted' }),
      item({ status: 'wanted' }),
    ]
    expect(trackerSummary(items)).toEqual({ total: 9, counts: { to_rip: 3, attention: 1, wanted: 2, done: 3 }, owned: 7, percentDone: 42 })
  })

  it('reports 0% with nothing owned, and 100% only when everything is done', () => {
    expect(trackerSummary([])).toMatchObject({ total: 0, owned: 0, percentDone: 0 })
    expect(trackerSummary([item({ status: 'wanted' })])).toMatchObject({ owned: 0, percentDone: 0 })
    expect(trackerSummary([item({ status: 'done' }), item({ status: 'attention' })]).percentDone).toBe(50)
    const almost = [...Array.from({ length: 199 }, () => item({ status: 'done' })), item({ status: 'to_rip' })]
    expect(trackerSummary(almost).percentDone).toBe(99)
  })
})

describe('filterTracker', () => {
  const items = [
    item({ id: 1, title: 'The Polar Express', year: '2004', status: 'attention', issue: 'Bonus features not detected', updatedAt: '2026-12-03T00:00:00.000Z' }),
    item({ id: 2, title: 'Heat', status: 'done', updatedAt: '2026-12-05T00:00:00.000Z' }),
    item({ id: 3, kind: 'tv', title: 'The Office', year: '2005', edition: 'Season 2', status: 'to_rip', updatedAt: '2026-12-04T00:00:00.000Z' }),
    item({ id: 4, kind: 'tv', title: 'The Office', year: '2005', edition: 'Season 10', status: 'wanted', notes: 'Best Buy steelbook', updatedAt: '2026-12-02T00:00:00.000Z' }),
    item({ id: 5, title: 'Amélie', year: '2001', status: 'to_rip', updatedAt: '2026-12-01T00:00:00.000Z' }),
  ]
  const all = { status: 'all' as const, kind: 'all' as const, q: '' }
  const ids = (rows: TrackerItem[]) => rows.map((r) => r.id)

  it('sorts by title, ignoring a leading "The", with seasons in number order', () => {
    expect(ids(filterTracker(items, all))).toEqual([5, 2, 3, 4, 1])
  })

  it('sorts by last changed, newest first', () => {
    expect(ids(filterTracker(items, all, 'updated'))).toEqual([2, 3, 1, 4, 5])
  })

  it('filters by status and type', () => {
    expect(ids(filterTracker(items, { ...all, status: 'to_rip' }))).toEqual([5, 3])
    expect(ids(filterTracker(items, { ...all, kind: 'tv' }))).toEqual([3, 4])
    expect(ids(filterTracker(items, { ...all, kind: 'movie', status: 'attention' }))).toEqual([1])
  })

  it('searches titles, years, editions, issues and notes, ignoring accents and case', () => {
    expect(ids(filterTracker(items, { ...all, q: 'amelie' }))).toEqual([5])
    expect(ids(filterTracker(items, { ...all, q: 'BONUS' }))).toEqual([1])
    expect(ids(filterTracker(items, { ...all, q: 'steelbook' }))).toEqual([4])
    expect(ids(filterTracker(items, { ...all, q: 'season 2' }))).toEqual([3])
    expect(ids(filterTracker(items, { ...all, q: '2004' }))).toEqual([1])
    expect(ids(filterTracker(items, { ...all, q: '   ' }))).toEqual([5, 2, 3, 4, 1])
    expect(filterTracker(items, { ...all, q: 'nothing like this' })).toEqual([])
  })

  it('does not reorder the list it was given', () => {
    const copy = [...items]
    filterTracker(items, all)
    expect(items).toEqual(copy)
  })
})

describe('editionSeasons', () => {
  it('reads the seasons a row names', () => {
    expect(editionSeasons('Season 2')).toEqual([2])
    expect(editionSeasons('season 02')).toEqual([2])
    expect(editionSeasons('S03')).toEqual([3])
    expect(editionSeasons('Series 4 (UK)')).toEqual([4])
    expect(editionSeasons('Seasons 1-3')).toEqual([1, 2, 3])
    expect(editionSeasons('Seasons 1–3 box set')).toEqual([1, 2, 3])
    expect(editionSeasons('Seasons 1 to 3')).toEqual([1, 2, 3])
    expect(editionSeasons('Seasons 1 & 3')).toEqual([1, 3])
    expect(editionSeasons('Seasons 1, 2 and 5')).toEqual([1, 2, 5])
  })

  it('finds none in other editions', () => {
    for (const edition of ['', 'Book 1', 'Complete series', 'Extended Edition', '4K', 'Specials', 'Disc 2', 'Volume 3']) {
      expect(editionSeasons(edition), edition).toEqual([])
    }
  })
})

describe('libraryLookup', () => {
  const index: LibraryIndex = {
    movies: [
      { name: 'Heat (1995) [tmdbid-949]', title: 'Heat', year: '1995', tmdbId: '949' },
      { name: 'The Thing (1982)', title: 'The Thing', year: '1982', tmdbId: null },
      { name: 'Amélie', title: 'Amélie', year: '', tmdbId: null },
    ],
    shows: [
      { name: 'The Office (2005)', title: 'The Office', year: '2005', tmdbId: null, seasons: [1, 2] },
      { name: 'Avatar - The Last Airbender (2005)', title: 'Avatar - The Last Airbender', year: '2005', tmdbId: null, seasons: [1] },
    ],
    problems: [],
  }
  const find = libraryLookup(index)
  const movie = (title: string, year = '', edition = '') => find({ kind: 'movie', title, year, edition })
  const tv = (title: string, edition = '', year = '') => find({ kind: 'tv', title, year, edition })

  it('finds a movie by title and year, ignoring case, accents and "The"', () => {
    expect(movie('Heat', '1995')).toEqual({ state: 'in', folder: 'Heat (1995) [tmdbid-949]' })
    expect(movie('heat')).toEqual({ state: 'in', folder: 'Heat (1995) [tmdbid-949]' })
    expect(movie('Thing', '1982')).toEqual({ state: 'in', folder: 'The Thing (1982)' })
    expect(movie('Amelie', '2001')).toEqual({ state: 'in', folder: 'Amélie' })
  })

  it('does not count a different year or a title that only starts the same', () => {
    expect(movie('The Thing', '1951')).toEqual({ state: 'out' })
    expect(movie('Heat 2')).toEqual({ state: 'out' })
    expect(movie('The Polar Express', '2004')).toEqual({ state: 'out' })
  })

  it('does not mix up movies and shows', () => {
    expect(tv('Heat')).toEqual({ state: 'out' })
    expect(movie('The Office')).toEqual({ state: 'out' })
  })

  it('finds a show by title, whatever year was typed', () => {
    expect(tv('The Office')).toEqual({ state: 'in', folder: 'The Office (2005)' })
    expect(tv('The Office', '', '2001')).toEqual({ state: 'in', folder: 'The Office (2005)' })
    expect(tv('Avatar: The Last Airbender', 'Book 1')).toEqual({ state: 'in', folder: 'Avatar - The Last Airbender (2005)' })
  })

  it('needs every season a row names to have episodes', () => {
    expect(tv('The Office', 'Season 2')).toEqual({ state: 'in', folder: 'The Office (2005)' })
    expect(tv('The Office', 'Seasons 1-2')).toEqual({ state: 'in', folder: 'The Office (2005)' })
    expect(tv('The Office', 'Season 3')).toEqual({ state: 'out' })
    expect(tv('The Office', 'Seasons 1-3')).toEqual({ state: 'out' })
  })

  it('says it cannot tell when that library could not be read', () => {
    const noTv = libraryLookup({ ...index, shows: null })
    expect(noTv({ kind: 'tv', title: 'The Office', year: '', edition: '' })).toEqual({ state: 'unknown' })
    expect(noTv({ kind: 'movie', title: 'Heat', year: '', edition: '' })).toEqual({ state: 'in', folder: 'Heat (1995) [tmdbid-949]' })
    const noMovies = libraryLookup({ ...index, movies: null })
    expect(noMovies({ kind: 'movie', title: 'Heat', year: '', edition: '' })).toEqual({ state: 'unknown' })
  })

  it('stays quick for a big library and a long list', () => {
    const big: LibraryIndex = {
      movies: Array.from({ length: 5000 }, (_, i) => ({ name: `Movie ${i} (2000)`, title: `Movie ${i}`, year: '2000', tmdbId: null })),
      shows: [],
      problems: [],
    }
    const started = performance.now()
    const lookup = libraryLookup(big)
    const found = Array.from({ length: 2000 }, (_, i) => lookup({ kind: 'movie', title: `Movie ${i * 2}`, year: '', edition: '' }))
    expect(found.every((m) => m.state === 'in')).toBe(true)
    expect(performance.now() - started).toBeLessThan(1000)
  })
})

describe('trackerCsv', () => {
  it('writes a header and one row per title with readable labels', () => {
    const csv = trackerCsv([
      item({ title: 'The Polar Express', year: '2004', status: 'attention', issue: 'Bonus features not detected', format: 'uhd', upc: '786936889246' }),
      item({ kind: 'tv', title: 'The Office', year: '', edition: 'Season 2', format: '', status: 'wanted' }),
    ])
    expect(csv.split('\r\n')).toEqual([
      'Title,Year,Type,Season or edition,Format,Status,Needs attention,Notes,Barcode,Added,Last changed',
      'The Polar Express,2004,Movie,,4K UHD,Needs attention,Bonus features not detected,,786936889246,2026-12-01T10:00:00.000Z,2026-12-01T10:00:00.000Z',
      'The Office,,TV,Season 2,,Want to buy,,,,2026-12-01T10:00:00.000Z,2026-12-01T10:00:00.000Z',
      '',
    ])
  })

  it('quotes commas, quotes and line breaks', () => {
    const csv = trackerCsv([item({ title: 'Crouching Tiger, Hidden Dragon', notes: 'Says "4K"\nbut is 1080p' })])
    expect(csv).toContain('"Crouching Tiger, Hidden Dragon",1995')
    expect(csv).toContain('"Says ""4K""\nbut is 1080p"')
  })

  it('stops spreadsheet apps from running a cell as a formula', () => {
    const csv = trackerCsv([item({ title: '=HYPERLINK("http://x")', notes: '+1 more', edition: '@home' })])
    expect(csv).toContain(`"'=HYPERLINK(""http://x"")"`)
    expect(csv).toContain(`'@home`)
    expect(csv).toContain(`'+1 more`)
  })

  it('writes just the header for an empty list', () => {
    expect(trackerCsv([])).toBe('Title,Year,Type,Season or edition,Format,Status,Needs attention,Notes,Barcode,Added,Last changed\r\n')
  })
})
