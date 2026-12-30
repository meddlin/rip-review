import { describe, expect, it } from 'vitest'
import {
  cleanName,
  findDuplicates,
  folderName,
  formatClock,
  formatLength,
  formatSize,
  guessRoles,
  normalizeTitle,
  parseEpisode,
  parseFolderName,
  parseMbid,
  parseRsyncProgress,
  pad,
  bytesPerSecond,
  etaSeconds,
  settleStatus,
  shortTitleNames,
  splitAtEpisode,
  trackFit,
} from '../src/lib/media'
import { clashingDests, commentaryDest, planVideoSave, type VideoSaveInput } from '../src/lib/plan'

describe('guessRoles', () => {
  it('flags play-all and extras on a TV disc', () => {
    expect(guessRoles([1320, 1290, 1335, 1310, 5255, 180], 'tv')).toEqual(['episode', 'episode', 'episode', 'episode', 'playall', 'extra'])
  })
  it('treats a two-title disc as episodes', () => {
    expect(guessRoles([1320, 1300], 'tv')).toEqual(['episode', 'episode'])
  })
  it('picks the longest title as the movie', () => {
    expect(guessRoles([150, 6900, 600, null], 'movie')).toEqual(['extra', 'main', 'extra', 'extra'])
  })
})

describe('names', () => {
  it('parses Jellyfin folder names', () => {
    expect(parseFolderName('Heat (1995) [tmdbid-949]')).toEqual({ title: 'Heat', year: '1995', tmdbId: '949' })
    expect(parseFolderName('Heat (1995)')).toEqual({ title: 'Heat', year: '1995', tmdbId: null })
    expect(parseFolderName('DISC_LABEL_1')).toEqual({ title: 'DISC_LABEL_1', year: '', tmdbId: null })
  })
  it('builds folder names', () => {
    expect(folderName('Heat', '1995', '949', true)).toBe('Heat (1995) [tmdbid-949]')
    expect(folderName('Heat', '1995', '949', false)).toBe('Heat (1995)')
    expect(folderName('Heat', '', null, true)).toBe('Heat')
  })
  it('cleans unsafe characters', () => {
    expect(cleanName('Avatar: The Last Airbender')).toBe('Avatar - The Last Airbender')
    expect(cleanName('What? / Why*')).toBe('What Why')
  })
  it('normalizes titles for comparison', () => {
    expect(normalizeTitle('The Lord of the Rings: The Fellowship of the Ring')).toBe(normalizeTitle('Lord of the Rings - The Fellowship of the Ring'))
    expect(normalizeTitle('Amélie')).toBe('amelie')
    expect(normalizeTitle('Fast & Furious')).toBe('fast and furious')
  })
  it('parses episode numbers', () => {
    expect(parseEpisode('Show - S01E05 - Name.mkv')).toEqual({ season: 1, episode: 5 })
    expect(parseEpisode('title_t00.mkv')).toBeNull()
  })
})

describe('findDuplicates', () => {
  const lib = [
    { name: 'Heat (1995) [tmdbid-949]', title: 'Heat', year: '1995', tmdbId: '949' },
    { name: 'Heat (1986)', title: 'Heat', year: '1986', tmdbId: null },
    { name: 'The Matrix (1999)', title: 'The Matrix', year: '1999', tmdbId: null },
  ]
  it('matches by TMDb id first', () => {
    expect(findDuplicates(lib, { title: 'Anything', year: '', tmdbId: '949' }).map((e) => e.name)).toEqual(['Heat (1995) [tmdbid-949]'])
  })
  it('matches by title and year', () => {
    expect(findDuplicates(lib, { title: 'heat', year: '1995', tmdbId: null }).map((e) => e.name)).toEqual(['Heat (1995) [tmdbid-949]'])
    expect(findDuplicates(lib, { title: 'Matrix', year: '1999', tmdbId: null }).map((e) => e.name)).toEqual(['The Matrix (1999)'])
  })
  it('without a year, matches every same-titled entry', () => {
    expect(findDuplicates(lib, { title: 'Heat', year: '', tmdbId: null })).toHaveLength(2)
  })
})

describe('misc parsing', () => {
  it('reads rsync progress', () => {
    expect(parseRsyncProgress('    243,394  84%  200.87MB/s    0:00:00 (xfr#1, to-chk=2/4)')).toEqual({ bytes: 243394, pct: 84, rate: 200.87 * 1024 ** 2 })
    expect(parseRsyncProgress('sending incremental file list')).toBeNull()
  })
  it('extracts MusicBrainz ids', () => {
    expect(parseMbid('https://musicbrainz.org/release/14da9257-d8aa-374b-9d9a-59435947afb5')).toBe('14da9257-d8aa-374b-9d9a-59435947afb5')
    expect(parseMbid('not an id')).toBeNull()
  })
  it('scores track-length fit', () => {
    expect(trackFit([100, 200], [102, 198])).toEqual({ countMatches: true, avgDiff: 2 })
    expect(trackFit([100], [100, 200]).countMatches).toBe(false)
  })
})

describe('planVideoSave', () => {
  const movie: VideoSaveInput = {
    type: 'movie',
    title: 'Heat',
    year: '1995',
    tmdbId: '949',
    includeTmdbId: true,
    files: [
      { rel: 'Heat (1995).mkv', role: 'main' },
      { rel: 'extras/title_t03.mkv', role: 'extra', extraFolder: 'featurettes' },
      { rel: 'title_t07.mkv', role: 'ignore' },
    ],
  }
  it('files a movie with typed extras', () => {
    const p = planVideoSave(movie)
    expect(p.errors).toEqual([])
    expect(p.moves).toEqual([
      { rel: 'Heat (1995).mkv', dest: 'Heat (1995) [tmdbid-949]/Heat (1995).mkv' },
      { rel: 'extras/title_t03.mkv', dest: 'Heat (1995) [tmdbid-949]/featurettes/title_t03.mkv' },
    ])
    expect(p.reject).toEqual(['title_t07.mkv'])
  })
  it('adds a version label for a second copy', () => {
    expect(planVideoSave({ ...movie, versionLabel: '4K' }).moves[0].dest).toBe('Heat (1995) [tmdbid-949]/Heat (1995) [tmdbid-949] - 4K.mkv')
  })
  it('needs exactly one main feature', () => {
    expect(planVideoSave({ ...movie, files: [{ rel: 'a.mkv', role: 'extra' }] }).errors).toContain('Choose exactly one main feature.')
  })

  const tv: VideoSaveInput = {
    type: 'tv',
    title: 'Avatar: The Last Airbender',
    year: '2005',
    tmdbId: '246',
    includeTmdbId: true,
    season: 1,
    firstEpisode: 5,
    episodeNames: { 5: 'The Southern Air Temple', 6: 'Imprisoned' },
    files: [
      { rel: 'title_t01.mkv', role: 'episode', order: 1 },
      { rel: 'title_t00.mkv', role: 'episode', order: 0 },
      { rel: 'title_t02.mkv', role: 'playall' },
      { rel: 'title_t03.mkv', role: 'extra' },
    ],
  }
  it('numbers TV episodes in the chosen order, continuing from E05', () => {
    const p = planVideoSave(tv)
    expect(p.errors).toEqual([])
    expect(p.moves).toEqual([
      { rel: 'title_t00.mkv', dest: 'Avatar - The Last Airbender (2005) [tmdbid-246]/Season 01/Avatar - The Last Airbender - S01E05 - The Southern Air Temple.mkv' },
      { rel: 'title_t01.mkv', dest: 'Avatar - The Last Airbender (2005) [tmdbid-246]/Season 01/Avatar - The Last Airbender - S01E06 - Imprisoned.mkv' },
      { rel: 'title_t03.mkv', dest: 'Avatar - The Last Airbender (2005) [tmdbid-246]/extras/S01 (E05-E06) title_t03.mkv' },
    ])
    expect(p.reject).toEqual(['title_t02.mkv'])
  })
  it('reuses the show folder already on the NAS', () => {
    const p = planVideoSave({ ...tv, existingShowFolder: 'Avatar The Last Airbender (2005)', episodeNames: {} })
    expect(p.moves[0].dest).toBe('Avatar The Last Airbender (2005)/Season 01/Avatar - The Last Airbender - S01E05.mkv')
  })
  it('refuses two files with the same destination', () => {
    const p = planVideoSave({
      ...movie,
      files: [
        { rel: 'Heat (1995).mkv', role: 'main' },
        { rel: 'a/x.mkv', role: 'extra' },
        { rel: 'b/x.mkv', role: 'extra' },
      ],
    })
    expect(p.errors).toContain("2 titles would be saved to the same file name. They're marked below.")
    expect([...clashingDests(p.moves)]).toEqual(['heat (1995) [tmdbid-949]/extras/x.mkv'])
  })
  it('counts every title that shares a name, across groups', () => {
    const p = planVideoSave({
      ...movie,
      files: [
        { rel: 'Heat (1995).mkv', role: 'main' },
        { rel: 'a.mkv', role: 'extra', name: 'Making Of' },
        { rel: 'b.mkv', role: 'extra', name: 'Making Of' },
        { rel: 'c.mkv', role: 'extra', name: 'Making Of' },
        { rel: 'd.mkv', role: 'extra', name: 'Trailer' },
        { rel: 'e.mkv', role: 'extra', name: 'Trailer' },
        { rel: 'f.mkv', role: 'extra', name: 'Interview' },
      ],
    })
    expect(p.errors).toContain("5 titles would be saved to the same file name. They're marked below.")
    expect([...clashingDests(p.moves)].sort()).toEqual(['heat (1995) [tmdbid-949]/extras/making of.mkv', 'heat (1995) [tmdbid-949]/extras/trailer.mkv'])
  })
})

describe('planVideoSave: second copy of a movie', () => {
  it('saves a labelled version into the existing folder', () => {
    const p = planVideoSave({
      type: 'movie',
      title: 'Heat',
      year: '1995',
      tmdbId: null,
      includeTmdbId: true,
      versionLabel: '4K',
      existingMovieFolder: 'Heat (1995) [tmdbid-949]',
      files: [{ rel: 'Heat (1995).mkv', role: 'main' }],
    })
    expect(p.moves).toEqual([{ rel: 'Heat (1995).mkv', dest: 'Heat (1995) [tmdbid-949]/Heat (1995) [tmdbid-949] - 4K.mkv' }])
  })
})

describe('planVideoSave: extras never collide across discs', () => {
  it('prefixes a labelled copy\'s extras with the label', () => {
    const p = planVideoSave({
      type: 'movie', title: 'Heat', year: '1995', tmdbId: null, includeTmdbId: true, versionLabel: 'Remux',
      existingMovieFolder: 'Heat (1995) [tmdbid-949]',
      files: [{ rel: 'Heat (1995).mkv', role: 'main' }, { rel: 'extras/title_t02.mkv', role: 'extra', extraFolder: 'featurettes' }],
    })
    expect(p.moves[1].dest).toBe('Heat (1995) [tmdbid-949]/featurettes/Remux - title_t02.mkv')
  })
})

describe('planVideoSave: names and explicit episode numbers', () => {
  it('names bonus features', () => {
    const p = planVideoSave({
      type: 'movie', title: 'Heat', year: '1995', tmdbId: '949', includeTmdbId: true,
      files: [
        { rel: 'Heat (1995).mkv', role: 'main' },
        { rel: 'extras/title_t02.mkv', role: 'extra', extraFolder: 'featurettes', name: 'The Making of HEAT' },
        { rel: 'extras/title_t10.mkv', role: 'extra', name: '' },
      ],
    })
    expect(p.moves.map((m) => m.dest)).toEqual([
      'Heat (1995) [tmdbid-949]/Heat (1995).mkv',
      'Heat (1995) [tmdbid-949]/featurettes/The Making of HEAT.mkv',
      'Heat (1995) [tmdbid-949]/extras/title_t10.mkv',
    ])
  })
  it('uses explicit episode numbers and names (disc order is not episode order)', () => {
    const p = planVideoSave({
      type: 'tv', title: 'Avatar The Last Airbender', year: '2005', tmdbId: null, includeTmdbId: false, season: 1,
      files: [
        { rel: 'title_t00.mkv', role: 'episode', episode: 10, name: 'Jet' },
        { rel: 'title_t02.mkv', role: 'episode', episode: 9, name: 'The Waterbending Scroll' },
        { rel: 'title_t17.mkv', role: 'extra', extraFolder: 'featurettes', name: 'Ask the Creators Featurette' },
      ],
    })
    expect(p.errors).toEqual([])
    expect(p.moves.map((m) => m.dest)).toEqual([
      'Avatar The Last Airbender (2005)/Season 01/Avatar The Last Airbender - S01E09 - The Waterbending Scroll.mkv',
      'Avatar The Last Airbender (2005)/Season 01/Avatar The Last Airbender - S01E10 - Jet.mkv',
      'Avatar The Last Airbender (2005)/featurettes/S01 (E09-E10) Ask the Creators Featurette.mkv',
    ])
  })
  it("names an episode's commentary version after the episode, like a commentary track saved on its own", () => {
    const p = planVideoSave({
      type: 'tv', title: 'Avatar - The Last Airbender', year: '2005', tmdbId: null, includeTmdbId: false, season: 1,
      files: [
        { rel: 'title_t05.mkv', role: 'episode', episode: 17, name: 'The Northern Air Temple' },
        { rel: 'title_t09.mkv', role: 'extra', name: 'The Northern Air Temple - Commentary', commentaryFor: 17 },
        // its episode isn't on this disc: an ordinary bonus feature
        { rel: 'title_t10.mkv', role: 'extra', name: 'The Waterbending Master - Commentary', commentaryFor: 18 },
      ],
    })
    expect(p.errors).toEqual([])
    expect(p.moves.map((m) => m.dest)).toEqual([
      'Avatar - The Last Airbender (2005)/Season 01/Avatar - The Last Airbender - S01E17 - The Northern Air Temple.mkv',
      'Avatar - The Last Airbender (2005)/extras/Avatar - The Last Airbender - S01E17 - The Northern Air Temple - Commentary.mkv',
      'Avatar - The Last Airbender (2005)/extras/S01 (E17-E17) The Waterbending Master - Commentary.mkv',
    ])
  })
  it('refuses two titles with the same episode number', () => {
    const p = planVideoSave({
      type: 'tv', title: 'Show', year: '', tmdbId: null, includeTmdbId: false, season: 1,
      files: [{ rel: 'a.mkv', role: 'episode', episode: 3 }, { rel: 'b.mkv', role: 'episode', episode: 3, name: 'x' }],
    })
    expect(p.errors).toContain('Two titles have the same episode number.')
  })
})

describe('guessRoles: edge cases', () => {
  it('treats a TV disc with fewer than two measurable titles as all episodes', () => {
    expect(guessRoles([1300, null], 'tv')).toEqual(['episode', 'episode'])
    expect(guessRoles([], 'tv')).toEqual([])
  })
  it('keeps titles of unknown length as episodes', () => {
    expect(guessRoles([1320, null, 1300, 1310], 'tv')).toEqual(['episode', 'episode', 'episode', 'episode'])
  })
})

describe('names: edge cases', () => {
  it('reads tmdbid tags in any case and with "="', () => {
    expect(parseFolderName('Heat (1995) [TMDBID=949]')).toEqual({ title: 'Heat', year: '1995', tmdbId: '949' })
  })
  it('only takes a year from the end of the name', () => {
    expect(parseFolderName('Blade Runner 2049 (2017)')).toEqual({ title: 'Blade Runner 2049', year: '2017', tmdbId: null })
    expect(parseFolderName('1917')).toEqual({ title: '1917', year: '', tmdbId: null })
  })
  it('drops only a leading article', () => {
    expect(normalizeTitle("A Bug's Life")).toBe('bug s life')
    expect(normalizeTitle('Into the Wild')).toBe('into the wild')
  })
  it('parses lower-case and three-digit episode numbers', () => {
    expect(parseEpisode('show - s02e10.mkv')).toEqual({ season: 2, episode: 10 })
    expect(parseEpisode('Show - S01E105 - Name.mkv')).toEqual({ season: 1, episode: 105 })
  })
})

describe('findDuplicates: edge cases', () => {
  const lib = [
    { name: 'Heat (1995) [tmdbid-949]', title: 'Heat', year: '1995', tmdbId: '949' },
    { name: 'Heat (1986)', title: 'Heat', year: '1986', tmdbId: null },
  ]
  it('a different TMDb id is a different movie, even with the same title', () => {
    expect(findDuplicates(lib, { title: 'Heat', year: '1995', tmdbId: '12345' })).toEqual([])
  })
  it('falls back to title and year for entries without a TMDb id', () => {
    expect(findDuplicates(lib, { title: 'Heat', year: '1986', tmdbId: '11111' }).map((e) => e.name)).toEqual(['Heat (1986)'])
  })
  it('matches nothing without a title or id', () => {
    expect(findDuplicates(lib, { title: '', year: '', tmdbId: null })).toEqual([])
  })
})

describe('misc parsing: edge cases', () => {
  it('reads rsync progress with unit suffixes and caps it at 100', () => {
    expect(parseRsyncProgress('      1.23G 100%   95.12MB/s    0:00:12')).toEqual({ bytes: Math.round(1.23 * 1024 ** 3), pct: 100, rate: 95.12 * 1024 ** 2 })
    expect(parseRsyncProgress('          0   0%    0.00kB/s    0:00:00')).toEqual({ bytes: 0, pct: 0, rate: 0 })
    expect(parseRsyncProgress(' 12,884,901,888  41%    1.05GB/s    0:00:17')).toMatchObject({ bytes: 12884901888, rate: 1.05 * 1024 ** 3 })
    expect(parseRsyncProgress('      1,000 120%')).toEqual({ bytes: 1000, pct: 100, rate: null })
  })
  it('lower-cases MusicBrainz ids and ignores surrounding space', () => {
    expect(parseMbid('  14DA9257-D8AA-374B-9D9A-59435947AFB5  ')).toBe('14da9257-d8aa-374b-9d9a-59435947afb5')
  })
  it('ignores release tracks of unknown length', () => {
    expect(trackFit([100, 200, 300], [101, null, 297])).toEqual({ countMatches: true, avgDiff: 2 })
    expect(trackFit([100], [null])).toEqual({ countMatches: true, avgDiff: null })
    expect(trackFit([], [])).toEqual({ countMatches: true, avgDiff: null })
  })
})

describe('formatting', () => {
  it('formats lengths', () => {
    expect(formatLength(null)).toBe('?')
    expect(formatLength(undefined)).toBe('?')
    expect(formatLength(Number.NaN)).toBe('?')
    expect(formatLength(0)).toBe('0:00')
    expect(formatLength(59.6)).toBe('1:00')
    expect(formatLength(1398)).toBe('23:18')
    expect(formatLength(3600)).toBe('1h00m')
    expect(formatLength(10227)).toBe('2h50m')
  })
  it('formats exact lengths the way a player shows them', () => {
    expect(formatClock(null)).toBe('')
    expect(formatClock(Number.NaN)).toBe('')
    expect(formatClock(0)).toBe('0:00')
    expect(formatClock(245.4)).toBe('4:05')
    expect(formatClock(1398)).toBe('23:18')
    expect(formatClock(3600)).toBe('1:00:00')
    expect(formatClock(10227)).toBe('2:50:27')
  })
  it('formats sizes', () => {
    expect(formatSize(0)).toBe('0 B')
    expect(formatSize(1023)).toBe('1023 B')
    expect(formatSize(1536)).toBe('1.5 KB')
    expect(formatSize(25 * 1024 ** 3)).toBe('25.0 GB')
    expect(formatSize(3 * 1024 ** 5)).toBe('3072.0 TB')
  })
  it('pads numbers', () => {
    expect(pad(5)).toBe('05')
    expect(pad(12)).toBe('12')
    expect(pad(7, 3)).toBe('007')
  })
})

describe('planVideoSave: validation', () => {
  const movie = (over: Partial<VideoSaveInput> = {}): VideoSaveInput => ({
    type: 'movie', title: 'Heat', year: '1995', tmdbId: null, includeTmdbId: false,
    files: [{ rel: 'Heat (1995).mkv', role: 'main' }], ...over,
  })
  const tv = (over: Partial<VideoSaveInput> = {}): VideoSaveInput => ({
    type: 'tv', title: 'Show', year: '', tmdbId: null, includeTmdbId: false, season: 1,
    files: [{ rel: 'title_t00.mkv', role: 'episode', order: 0 }], ...over,
  })

  it('needs a title that survives cleaning', () => {
    expect(planVideoSave(movie({ title: '  ' })).errors).toContain('Set a title.')
    expect(planVideoSave(movie({ title: '???' })).errors).toContain('Set a title.')
  })
  it('needs a 4-digit year (or none)', () => {
    expect(planVideoSave(movie({ year: '95' })).errors).toContain('Year must be 4 digits.')
    expect(planVideoSave(movie({ year: '' })).errors).toEqual([])
  })
  it('names a movie without a year or id', () => {
    const p = planVideoSave(movie({ year: '', includeTmdbId: true, files: [{ rel: 'x.mkv', role: 'main' }] }))
    expect(p.folder).toBe('Heat')
    expect(p.moves).toEqual([{ rel: 'x.mkv', dest: 'Heat/Heat.mkv' }])
  })
  it('keeps the file extension, lower-cased, and defaults to .mkv', () => {
    expect(planVideoSave(movie({ files: [{ rel: 'HEAT.MP4', role: 'main' }] })).moves[0].dest).toBe('Heat (1995)/Heat (1995).mp4')
    expect(planVideoSave(movie({ files: [{ rel: 'title_t00', role: 'main' }] })).moves[0].dest).toBe('Heat (1995)/Heat (1995).mkv')
  })
  it('spots clashing names regardless of case', () => {
    const p = planVideoSave(movie({
      files: [{ rel: 'Heat (1995).mkv', role: 'main' }, { rel: 'a/X.mkv', role: 'extra' }, { rel: 'b/x.mkv', role: 'extra' }],
    }))
    expect(p.errors).toContain("2 titles would be saved to the same file name. They're marked below.")
  })
  it('checks season and first episode numbers', () => {
    expect(planVideoSave(tv({ season: -1 })).errors).toContain('Season must be 0 or more.')
    expect(planVideoSave(tv({ firstEpisode: 0 })).errors).toContain('First episode must be 1 or more.')
    expect(planVideoSave(tv({ files: [{ rel: 'a.mkv', role: 'episode', episode: 0 }] })).errors).toContain('Episode numbers must be 1 or more.')
  })
  it('needs at least one episode on a TV disc', () => {
    expect(planVideoSave(tv({ files: [{ rel: 'a.mkv', role: 'extra' }] })).errors).toContain('Mark at least one title as an episode.')
  })
  it('files season 0 as specials', () => {
    expect(planVideoSave(tv({ season: 0 })).moves[0].dest).toBe('Show/Season 00/Show - S00E01.mkv')
  })
  it('widens episode numbers past 99', () => {
    const p = planVideoSave(tv({
      files: [
        { rel: 'a.mkv', role: 'episode', episode: 99 },
        { rel: 'b.mkv', role: 'episode', episode: 100 },
        { rel: 'c.mkv', role: 'extra' },
      ],
    }))
    expect(p.moves.map((m) => m.dest)).toEqual([
      'Show/Season 01/Show - S01E099.mkv',
      'Show/Season 01/Show - S01E100.mkv',
      'Show/extras/S01 (E099-E100) c.mkv',
    ])
  })
  it('files a "main" title on a TV disc as an extra', () => {
    const p = planVideoSave(tv({ files: [{ rel: 'title_t00.mkv', role: 'episode', order: 0 }, { rel: 'title_t05.mkv', role: 'main' }] }))
    expect(p.moves[1].dest).toBe('Show/extras/S01 (E01-E01) title_t05.mkv')
  })
})

describe('planVideoSave: audio tracks', () => {
  const topGun = (files: VideoSaveInput['files']): VideoSaveInput => ({ type: 'movie', title: 'Top Gun', year: '1986', tmdbId: null, includeTmdbId: false, files })

  it('saves a commentary copy as a bonus feature with only its commentary track', () => {
    const p = planVideoSave(topGun([
      { rel: 'Top-Gun (1986).mkv', role: 'main' },
      { rel: 'extras/Top Gun_t02.mkv', role: 'extra', name: 'Commentary', audio: [11] },
    ]))
    expect(p.errors).toEqual([])
    expect(p.moves).toEqual([
      { rel: 'Top-Gun (1986).mkv', dest: 'Top Gun (1986)/Top Gun (1986).mkv' }, // no audio: moved as it is
      { rel: 'extras/Top Gun_t02.mkv', dest: 'Top Gun (1986)/extras/Commentary.mkv', audio: [11] },
    ])
  })
  it('keeps the tracks in the file\'s order, once each', () => {
    const p = planVideoSave(topGun([{ rel: 'a.mkv', role: 'main', audio: [11, 0, 1, 0] }]))
    expect(p.moves[0].audio).toEqual([0, 1, 11])
  })
  it('works for TV episodes and extras too', () => {
    const p = planVideoSave({ type: 'tv', title: 'Show', year: '', tmdbId: null, includeTmdbId: false, files: [
      { rel: 'e1.mkv', role: 'episode', order: 0, audio: [1] },
      { rel: 'x.mkv', role: 'extra', audio: [0] },
    ] })
    expect(p.moves.map((m) => m.audio)).toEqual([[1], [0]])
  })
  it('needs at least one track, numbered from 0', () => {
    expect(planVideoSave(topGun([{ rel: 'a.mkv', role: 'main', audio: [] }])).errors).toContain('Keep at least one audio track in a.mkv.')
    expect(planVideoSave(topGun([{ rel: 'a.mkv', role: 'main', audio: [-1] }])).errors).toContain('Audio track numbers in a.mkv must be whole numbers, 0 or more.')
    expect(planVideoSave(topGun([{ rel: 'a.mkv', role: 'main', audio: [1.5] }])).errors).toContain('Audio track numbers in a.mkv must be whole numbers, 0 or more.')
  })
  it('ignores the choice on a title that is not saved', () => {
    const p = planVideoSave(topGun([{ rel: 'a.mkv', role: 'main' }, { rel: 'b.mkv', role: 'ignore', audio: [] }]))
    expect(p.errors).toEqual([])
    expect(p.reject).toEqual(['b.mkv'])
  })
})

describe('planVideoSave: commentaries saved on their own', () => {
  const topGun = (files: VideoSaveInput['files']): VideoSaveInput => ({ type: 'movie', title: 'Top Gun', year: '1986', tmdbId: null, includeTmdbId: false, files })
  const show = (files: VideoSaveInput['files']): VideoSaveInput => ({ type: 'tv', title: 'Avatar - The Last Airbender', year: '2005', tmdbId: null, includeTmdbId: false, season: 1, firstEpisode: 11, files })

  it('copies the movie with just its commentary into extras/, and leaves the commentary out of the movie', () => {
    const p = planVideoSave(topGun([{ rel: 'title_t00.mkv', role: 'main', audio: [0, 1, 2], commentary: [2] }]))
    expect(p.errors).toEqual([])
    expect(p.moves).toEqual([
      { rel: 'title_t00.mkv', dest: 'Top Gun (1986)/Top Gun (1986).mkv', audio: [0, 1] },
      { rel: 'title_t00.mkv', dest: 'Top Gun (1986)/extras/Top Gun (1986) - Commentary.mkv', audio: [2], copy: true },
    ])
  })
  it('names an episode’s commentary after the episode, in the show’s extras folder', () => {
    const p = planVideoSave({
      ...show([{ rel: 'title_t00.mkv', role: 'episode', order: 0, audio: [0, 4], commentary: [4] }]),
      episodeNames: { 11: 'The Waterbending Master' },
    })
    expect(p.moves.map((m) => m.dest)).toEqual([
      'Avatar - The Last Airbender (2005)/Season 01/Avatar - The Last Airbender - S01E11 - The Waterbending Master.mkv',
      'Avatar - The Last Airbender (2005)/extras/Avatar - The Last Airbender - S01E11 - The Waterbending Master - Commentary.mkv',
    ])
    expect(p.moves.map((m) => m.audio)).toEqual([[0], [4]])
  })
  it('puts a bonus feature’s commentary next to it, and numbers several', () => {
    const p = planVideoSave(topGun([
      { rel: 'a.mkv', role: 'main' },
      { rel: 'b.mkv', role: 'extra', extraFolder: 'featurettes', name: 'Making Of', audio: [0, 1, 2], commentary: [2, 1] },
    ]))
    expect(p.errors).toEqual([])
    expect(p.moves.slice(1)).toEqual([
      { rel: 'b.mkv', dest: 'Top Gun (1986)/featurettes/Making Of.mkv', audio: [0] },
      { rel: 'b.mkv', dest: 'Top Gun (1986)/featurettes/Making Of - Commentary 1.mkv', audio: [1], copy: true },
      { rel: 'b.mkv', dest: 'Top Gun (1986)/featurettes/Making Of - Commentary 2.mkv', audio: [2], copy: true },
    ])
  })
  it('keeps a second copy’s commentary apart from the first copy’s', () => {
    const p = planVideoSave({ ...topGun([{ rel: 'a.mkv', role: 'main', audio: [0, 1], commentary: [1] }]), versionLabel: '4K' })
    expect(p.moves[1].dest).toBe('Top Gun (1986)/extras/Top Gun (1986) - 4K - Commentary.mkv')
  })
  it('needs the title to keep a track of its own', () => {
    const p = planVideoSave(topGun([{ rel: 'a.mkv', role: 'main', audio: [2], commentary: [2] }]))
    expect(p.errors).toContain('Every audio track kept in a.mkv is a commentary: keep one of its other tracks, or make it a bonus feature.')
    expect(planVideoSave(topGun([{ rel: 'a.mkv', role: 'main', audio: [0], commentary: [-1] }])).errors).toContain('Commentary track numbers in a.mkv must be whole numbers, 0 or more.')
  })
  it('marks a commentary that would land on another title’s name', () => {
    const p = planVideoSave(topGun([
      { rel: 'a.mkv', role: 'main', audio: [0, 1], commentary: [1] },
      { rel: 'b.mkv', role: 'extra', name: 'Top Gun (1986) - Commentary' },
    ]))
    expect([...clashingDests(p.moves)]).toEqual(['top gun (1986)/extras/top gun (1986) - commentary.mkv'])
  })
  it('ignores commentaries on a title that is not saved', () => {
    const p = planVideoSave(topGun([{ rel: 'a.mkv', role: 'main' }, { rel: 'b.mkv', role: 'ignore', commentary: [1] }]))
    expect(p.moves).toHaveLength(1)
  })
})

describe('commentaryDest', () => {
  it('goes in extras/ beside a movie or season, or next to a bonus feature', () => {
    expect(commentaryDest('Heat (1995)/Heat (1995).mkv', 'Heat (1995)')).toBe('Heat (1995)/extras/Heat (1995) - Commentary.mkv')
    expect(commentaryDest('Show/Season 02/Show - S02E01.mp4', 'Show', 2)).toBe('Show/extras/Show - S02E01 - Commentary 2.mp4')
    expect(commentaryDest('Show/behind the scenes/S01 (E01-E05) Gag Reel.mkv', 'Show')).toBe('Show/behind the scenes/S01 (E01-E05) Gag Reel - Commentary.mkv')
  })
})

describe('shortTitleNames', () => {
  it("drops the disc label ARM puts at the start of every title's file name", () => {
    const rels = ['Avatar- The Last Airbender Book Two- Earth Disc 3_t00.mkv', 'Avatar- The Last Airbender Book Two- Earth Disc 3_t01.mkv', 'Avatar- The Last Airbender Book Two- Earth Disc 3_t13.mkv']
    expect([...shortTitleNames(rels).values()]).toEqual(['t00.mkv', 't01.mkv', 't13.mkv'])
  })
  it('keeps names that share little, and a title on its own', () => {
    const movie = ['Heat (1995).mkv', 'extras/title_t03.mkv', 'extras/title_t04.mkv']
    expect([...shortTitleNames(movie).values()]).toEqual(movie)
    expect([...shortTitleNames(['title_t00.mkv', 'title_t01.mkv']).values()]).toEqual(['title_t00.mkv', 'title_t01.mkv'])
    expect([...shortTitleNames(['Some Disc_t00.mkv']).values()]).toEqual(['Some Disc_t00.mkv'])
  })
})

describe('splitAtEpisode', () => {
  it('cuts after the episode code and the separator that follows', () => {
    expect(splitAtEpisode('Avatar - The Last Airbender (2005) - S01E17 - The Northern Air Temple.mkv')).toEqual([
      'Avatar - The Last Airbender (2005) - S01E17 - ',
      'The Northern Air Temple.mkv',
    ])
    expect(splitAtEpisode('show.s02e03.mkv')).toEqual(['show.s02e03', '.mkv'])
  })
  it('keeps a multi-episode code whole', () => {
    expect(splitAtEpisode('Show - S01E01-E02 - Pilot.mkv')).toEqual(['Show - S01E01-E02 - ', 'Pilot.mkv'])
    expect(splitAtEpisode('Show S01E01E02 Pilot.mkv')).toEqual(['Show S01E01E02 ', 'Pilot.mkv'])
  })
  it('gives null with no code or nothing after it', () => {
    expect(splitAtEpisode('Pilot.mkv')).toBeNull()
    expect(splitAtEpisode('Show - S01E01 - ')).toBeNull()
  })
  it('stays fast on long names that nearly match', () => {
    const start = performance.now()
    expect(splitAtEpisode(`${'S1E'.repeat(20000)}x`)).toBeNull()
    expect(splitAtEpisode(`S01E01${'-'.repeat(20000)}`)).toBeNull()
    expect(performance.now() - start).toBeLessThan(500)
  })
})

describe('write progress', () => {
  it('measures growth between two samples of a folder', () => {
    expect(bytesPerSecond(undefined, 500, 10_000)).toBeNull()
    expect(bytesPerSecond({ size: 0, at: 0 }, 50_000_000, 5000)).toBe(10_000_000)
    expect(bytesPerSecond({ size: 900, at: 0 }, 100, 5000)).toBe(0) // shrank: a file moved out
    expect(bytesPerSecond({ size: 0, at: 4900 }, 100, 5000)).toBeNull() // too close together to trust
  })
  it('counts down to review once a rip stops changing', () => {
    const settle = 10 * 60_000
    expect(settleStatus(3000, settle, null)).toMatchObject({ writing: true })
    expect(settleStatus(60_000, settle, 20_000_000)).toMatchObject({ writing: true })
    expect(settleStatus(3 * 60_000, settle, 0)).toEqual({ writing: false, remainingMs: 7 * 60_000, fraction: 0.3 })
    expect(settleStatus(12 * 60_000, settle, 0)).toEqual({ writing: false, remainingMs: 0, fraction: 1 })
  })
  it('estimates time left at the current speed', () => {
    expect(etaSeconds(1000, 100)).toBe(10)
    expect(etaSeconds(1000, 0)).toBeNull()
    expect(etaSeconds(1000, null)).toBeNull()
  })
})
