import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  alignTitles,
  cleanEpisodeName,
  extraFolderFor,
  isConfident,
  parseDuration,
  rankDiscs,
  suggestFromDisc,
  type DdbDisc,
  type DdbItem,
  type DdbMedia,
  type DdbTitle,
  type DiscMatch,
  type RipFile,
} from '../src/lib/discdb'

// Real TheDiscDB records (trimmed), fetched 2026-12-03
const heat: DdbMedia[] = JSON.parse(readFileSync(new URL('./fixtures/discdb-heat.json', import.meta.url), 'utf8'))
const avatar: DdbMedia[] = JSON.parse(readFileSync(new URL('./fixtures/discdb-avatar.json', import.meta.url), 'utf8'))

/** What ARM leaves for a disc: titles shorter than MINLENGTH skipped, the rest numbered
 *  title_t00, title_t01… in disc order, lengths nudged by the re-encode. */
function simulateArm(media: DdbMedia, release: string, disc: string, minLength = 120, opts: { mainName?: string } = {}): RipFile[] {
  const d = media.releases.find((r) => r.title === release)!.discs.find((x) => x.name === disc)!
  const kept = d.titles.filter((t) => (parseDuration(t.duration) ?? 0) >= minLength).sort((a, b) => a.index - b.index)
  return kept.map((t, i) => {
    const length = (parseDuration(t.duration) as number) + (i % 2 ? 0.4 : -0.3)
    const isMain = t.item?.type === 'MainMovie'
    return { rel: isMain && opts.mainName ? opts.mainName : `extras/title_t${String(i).padStart(2, '0')}.mkv`, length }
  })
}

describe('helpers', () => {
  it('parses durations', () => {
    expect(parseDuration('2:50:27')).toBe(10227)
    expect(parseDuration('23:18')).toBe(1398)
    expect(parseDuration(null)).toBeNull()
  })
  it('maps item types to Jellyfin folders', () => {
    expect(extraFolderFor('Featurette')).toBe('featurettes')
    expect(extraFolderFor('DeletedScene')).toBe('deleted scenes')
    expect(extraFolderFor('Trailer')).toBe('trailers')
    expect(extraFolderFor('Interview')).toBe('interviews')
    expect(extraFolderFor('Extra')).toBe('extras')
  })
  it('drops intro variants from episode names', () => {
    expect(cleanEpisodeName('Jet - No Intro')).toBe('Jet')
    expect(cleanEpisodeName('The Storm - With Intro')).toBe('The Storm')
  })
})

describe('Heat (1995), 2009 Blu-ray', () => {
  const files = simulateArm(heat.find((m) => m.title === 'Heat')!, 'Heat Blu-Ray', 'Blu-Ray 2009', 120, { mainName: 'Heat (1995).mkv' })
  const [best] = rankDiscs(files, heat, 'movie')

  it('picks the right disc and is confident', () => {
    expect(best.media).toBe('Heat')
    expect(best.release).toBe('Heat Blu-Ray')
    expect(best.tmdbId).toBe('949')
    expect(isConfident(best)).toBe(true)
  })
  it('names every catalogued extra and files it in the right folder', () => {
    const by = Object.fromEntries(best.suggestions.map((s) => [s.rel, s]))
    expect(by['Heat (1995).mkv'].role).toBe('main')
    // title_t01 is the unnamed 5:40 title on the disc (#1); the Making-of is t02
    expect(by['extras/title_t02.mkv']).toMatchObject({ role: 'extra', extraFolder: 'featurettes', name: 'The Making of HEAT' })
    expect(by['extras/title_t03.mkv']).toMatchObject({ extraFolder: 'deleted scenes', name: 'Deleted Scenes' })
    expect(by['extras/title_t04.mkv']).toMatchObject({ extraFolder: 'trailers', name: 'Trailers' })
    expect(by['extras/title_t08.mkv']).toMatchObject({ extraFolder: 'interviews', name: 'Pacino and DeNiro - The Conversation' })
    expect(by['extras/title_t09.mkv']).toMatchObject({ extraFolder: 'featurettes', name: 'Return to the Scene of the Crime' })
  })
  it('leaves titles TheDiscDB has no name for unnamed', () => {
    const unnamed = best.suggestions.filter((s) => !s.name)
    expect(unnamed.map((s) => s.rel)).toEqual(['extras/title_t01.mkv', 'extras/title_t10.mkv', 'extras/title_t11.mkv', 'extras/title_t12.mkv'])
    expect(unnamed.every((s) => s.note.includes('not named'))).toBe(true)
  })
})

describe('Avatar: The Last Airbender, Book One Disc Two', () => {
  const files = simulateArm(avatar[0], 'The Complete Series', 'Book One: Water Disc Two')
  const ranked = rankDiscs(files, avatar, 'tv')
  const best = ranked[0]
  const by = Object.fromEntries(best.suggestions.map((s) => [s.rel, s]))

  it('picks disc two, season 1', () => {
    expect(best.disc).toBe('Book One: Water Disc Two')
    expect(best.season).toBe(1)
    expect(isConfident(best)).toBe(true)
  })
  it('numbers episodes from the database, not disc order', () => {
    // title_t02 is S1E9 on this disc even though it comes third
    expect(by['extras/title_t02.mkv'].episode).toBe(9)
    expect(by['extras/title_t00.mkv'].episode).toBe(10)
  })
  it('tells same-length titles apart by their order on the disc', () => {
    // E11 and E14 (No Intro) are both 23:18
    expect(by['extras/title_t01.mkv'].episode).toBe(11)
    expect(by['extras/title_t05.mkv'].episode).toBe(14)
  })
  it('keeps the longer version when an episode is on the disc twice', () => {
    expect(by['extras/title_t00.mkv'].role).toBe('ignore') // E10 "No Intro"
    expect(by['extras/title_t09.mkv']).toMatchObject({ role: 'episode', episode: 10, name: 'Jet' }) // E10 "With Intro"
    const kept = best.suggestions.filter((s) => s.role === 'episode').map((s) => s.episode).sort((a, b) => a! - b!)
    expect(kept).toEqual([9, 10, 11, 12, 13, 14, 15, 16])
  })
  it('sets aside "Play All" and names the bonus features', () => {
    expect(by['extras/title_t08.mkv'].role).toBe('playall')
    expect(by['extras/title_t17.mkv']).toMatchObject({ role: 'extra', extraFolder: 'featurettes', name: 'Ask the Creators Featurette' })
  })
})

// --- Small made-up discs, for the cases the real fixtures don't cover ---------------------
const title = (index: number, duration: string | null, item: DdbItem | null = null, itemType?: string): DdbTitle => ({ index, duration, item, itemType })
const disc = (titles: DdbTitle[], name = 'Disc 1'): DdbDisc => ({ name, format: 'Blu-Ray', titles })
const media = (name: string, type: string, discs: DdbDisc[], tmdb: string | null = null): DdbMedia => ({
  title: name, year: 2000, type, externalids: { tmdb }, releases: [{ title: `${name} Blu-Ray`, discs }],
})

describe('helpers: edge cases', () => {
  it('parses durations it can and rejects the rest', () => {
    expect(parseDuration(42)).toBe(42)
    expect(parseDuration(' 1:00:00 ')).toBe(3600)
    expect(parseDuration('')).toBeNull()
    expect(parseDuration(undefined)).toBeNull()
    expect(parseDuration('1:xx')).toBeNull()
  })
  it('maps the less common item types', () => {
    expect(extraFolderFor('BehindTheScenes')).toBe('behind the scenes')
    expect(extraFolderFor('Making Of')).toBe('behind the scenes')
    expect(extraFolderFor('deleted_scene')).toBe('deleted scenes')
    expect(extraFolderFor('Teaser')).toBe('trailers')
    expect(extraFolderFor('Scene')).toBe('scenes')
    expect(extraFolderFor('Short')).toBe('shorts')
    expect(extraFolderFor('Commentary')).toBe('extras')
  })
  it('drops bracketed and en-dash intro variants, but not "intro" in a real name', () => {
    expect(cleanEpisodeName('Jet (No Intro)')).toBe('Jet')
    expect(cleanEpisodeName('Jet – Without Intro')).toBe('Jet')
    expect(cleanEpisodeName('Intro to Bending')).toBe('Intro to Bending')
  })
})

describe('alignTitles', () => {
  const titles = [title(0, '10:00'), title(1, '20:00'), title(2, '2:00:00'), title(3, '2:00:02')]

  it('pairs numbered files with titles in disc order, within 3 seconds', () => {
    const files: RipFile[] = [{ rel: 'title_t00.mkv', length: 600 }, { rel: 'title_t01.mkv', length: 1203 }]
    expect(alignTitles(files, titles)).toEqual([{ file: 0, title: 0, diff: 0 }, { file: 1, title: 1, diff: 3 }])
  })
  it('leaves a file unpaired when no title is within 3 seconds', () => {
    expect(alignTitles([{ rel: 'title_t00.mkv', length: 1204 }], titles)).toEqual([])
  })
  it('pairs renamed files (no title number) with the closest unused title', () => {
    const files: RipFile[] = [{ rel: 'Movie (2000).mkv', length: 7201.5 }, { rel: 'title_t01.mkv', length: 600 }]
    expect(alignTitles(files, titles)).toEqual([{ file: 1, title: 0, diff: 0 }, { file: 0, title: 3, diff: 0.5 }])
  })
  it('skips files of unknown length', () => {
    expect(alignTitles([{ rel: 'title_t00.mkv', length: null }, { rel: 'Movie.mkv', length: null }], titles)).toEqual([])
  })
})

describe('suggestFromDisc', () => {
  it('suggests the main feature, named extras by type, and flags unnamed titles', () => {
    const d = disc([
      title(0, '1:50:00', { title: 'The Movie', type: 'MainMovie' }),
      title(1, '10:00', { title: 'Making It', type: 'Featurette' }),
      title(2, '5:00'),
      title(3, '2:30', { title: 'Theatrical Trailer', type: '' }, 'Trailer'),
    ])
    const files: RipFile[] = [
      { rel: 'The Movie (2000).mkv', length: 6600 },
      { rel: 'extras/title_t01.mkv', length: 600 },
      { rel: 'extras/title_t02.mkv', length: 300 },
      { rel: 'extras/title_t03.mkv', length: 150 },
      { rel: 'extras/title_t04.mkv', length: null },
    ]
    const s = suggestFromDisc(files, d, 'movie')
    expect(s).toMatchObject({ disc: 'Disc 1', format: 'Blu-Ray', named: 3, matched: 4, total: 4, season: null })
    const by = Object.fromEntries(s.suggestions.map((x) => [x.rel, x]))
    expect(by['The Movie (2000).mkv']).toMatchObject({ role: 'main', name: 'The Movie', note: 'TheDiscDB: MainMovie · The Movie' })
    expect(by['extras/title_t01.mkv']).toMatchObject({ role: 'extra', extraFolder: 'featurettes', name: 'Making It' })
    expect(by['extras/title_t02.mkv'].role).toBe('extra')
    expect(by['extras/title_t02.mkv'].name).toBeUndefined()
    // item.type is empty, so the title's itemType decides the folder
    expect(by['extras/title_t03.mkv']).toMatchObject({ role: 'extra', extraFolder: 'trailers', name: 'Theatrical Trailer' })
    expect(by['extras/title_t04.mkv']).toBeUndefined()
  })

  it('sets aside a second copy of the main feature that the disc has no title for', () => {
    // ARM renamed its main feature, and also ripped the same title as title_t08 into extras.
    // The numbered copy takes the disc's MainMovie title, leaving the renamed one unmatched.
    const d = disc([
      title(7, '15:00', { title: 'Making It', type: 'Featurette' }),
      title(8, '2:10:40', { title: 'The Movie', type: 'MainMovie' }),
    ])
    const files: RipFile[] = [
      { rel: 'The Movie (2022).mkv', length: 7841 },
      { rel: 'extras/The Movie_t07.mkv', length: 900 },
      { rel: 'extras/The Movie_t08.mkv', length: 7840.4 },
    ]
    const by = Object.fromEntries(suggestFromDisc(files, d, 'movie').suggestions.map((x) => [x.rel, x]))
    expect(by['extras/The Movie_t08.mkv']).toMatchObject({ role: 'main', name: 'The Movie' })
    expect(by['The Movie (2022).mkv']).toMatchObject({ role: 'ignore' })
    expect(by['The Movie (2022).mkv'].note).toMatch(/another copy of the main feature/i)
  })

  it('leaves alone an unmatched title that is not the main feature’s length', () => {
    const d = disc([title(0, '2:10:40', { title: 'The Movie', type: 'MainMovie' })])
    const files: RipFile[] = [
      { rel: 'extras/title_t00.mkv', length: 7840 },
      { rel: 'extras/title_t01.mkv', length: 7700 },
    ]
    const by = Object.fromEntries(suggestFromDisc(files, d, 'movie').suggestions.map((x) => [x.rel, x]))
    expect(by['extras/title_t00.mkv'].role).toBe('main')
    expect(by['extras/title_t01.mkv']).toBeUndefined()
  })

  it('sets aside "Play All" titles and picks the most common season', () => {
    const ep = (n: number | null, season: string, name = `Episode ${n}`) => ({ title: name, type: 'Episode', season, episode: n })
    const d = disc([
      title(0, '22:00', ep(3, '1')),
      title(1, '22:10', ep(4, '1')),
      title(2, '22:20', ep(1, '2')),
      title(3, '1:06:30', ep(null, '1', 'Play All')),
      title(4, '1:06:40', ep(5, '1', 'Play All Episodes')),
    ])
    const files = d.titles.map((t, i) => ({ rel: `title_t0${i}.mkv`, length: parseDuration(t.duration) }))
    const s = suggestFromDisc(files, d, 'tv')
    expect(s.season).toBe(1)
    expect(s.suggestions.map((x) => [x.role, x.season, x.episode])).toEqual([
      ['episode', 1, 3],
      ['episode', 1, 4],
      ['episode', 2, 1],
      ['playall', undefined, undefined],
      ['playall', undefined, undefined],
    ])
  })
})

describe('rankDiscs', () => {
  const files: RipFile[] = [{ rel: 'title_t00.mkv', length: 600 }, { rel: 'title_t01.mkv', length: 1200 }]
  const extra = (name: string) => ({ title: name, type: 'Featurette' })
  const oneNamed = disc([title(0, '10:00', extra('A')), title(1, '20:00')], 'One named')
  const twoNamed = disc([title(0, '10:00', extra('A')), title(1, '20:00', extra('B'))], 'Two named')
  const noneNamed = disc([title(0, '10:00'), title(1, '20:00')], 'None named')

  it('ranks discs by how many titles they name, and carries the media details', () => {
    const ranked = rankDiscs(files, [media('Movie', 'Movie', [oneNamed, twoNamed, noneNamed], '603')], 'movie')
    expect(ranked.map((m) => m.disc)).toEqual(['Two named', 'One named'])
    expect(ranked[0]).toMatchObject({ media: 'Movie', year: 2000, type: 'movie', tmdbId: '603', release: 'Movie Blu-Ray' })
  })
  it('only looks at media of the kind being reviewed', () => {
    const all = [media('Film', 'Movie', [oneNamed]), media('Show', 'Series', [twoNamed])]
    expect(rankDiscs(files, all, 'movie').map((m) => m.media)).toEqual(['Film'])
    expect(rankDiscs(files, all, 'tv').map((m) => m.media)).toEqual(['Show'])
  })
  it('returns at most `limit` discs', () => {
    expect(rankDiscs(files, [media('Movie', 'Movie', [twoNamed, twoNamed, twoNamed])], 'movie', 2)).toHaveLength(2)
  })
})

describe('isConfident', () => {
  const match = (named: number, total: number) => ({ named, total }) as DiscMatch
  it('needs at least two named titles (or all of them) and half the rip', () => {
    expect(isConfident(match(1, 1))).toBe(true)
    expect(isConfident(match(1, 2))).toBe(false)
    expect(isConfident(match(2, 4))).toBe(true)
    expect(isConfident(match(2, 5))).toBe(false)
    expect(isConfident(match(0, 0))).toBe(false)
  })
})
