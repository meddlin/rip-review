import { describe, expect, it } from 'vitest'
import {
  cleanName,
  findDuplicates,
  folderName,
  guessRoles,
  normalizeTitle,
  parseEpisode,
  parseFolderName,
  parseMbid,
  parseRsyncProgress,
  trackFit,
} from '../src/lib/media'
import { planVideoSave, type VideoSaveInput } from '../src/lib/plan'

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
    expect(parseRsyncProgress('    243,394  84%  200.87MB/s    0:00:00 (xfr#1, to-chk=2/4)')).toBe(84)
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
    expect(planVideoSave({ ...movie, versionLabel: '4K' }).moves[0].dest).toBe('Heat (1995) [tmdbid-949]/Heat (1995) - 4K.mkv')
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
    expect(p.errors).toContain('Two titles would be saved to the same file name.')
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
    expect(p.moves).toEqual([{ rel: 'Heat (1995).mkv', dest: 'Heat (1995) [tmdbid-949]/Heat (1995) - 4K.mkv' }])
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
  it('refuses two titles with the same episode number', () => {
    const p = planVideoSave({
      type: 'tv', title: 'Show', year: '', tmdbId: null, includeTmdbId: false, season: 1,
      files: [{ rel: 'a.mkv', role: 'episode', episode: 3 }, { rel: 'b.mkv', role: 'episode', episode: 3, name: 'x' }],
    })
    expect(p.errors).toContain('Two titles have the same episode number.')
  })
})
