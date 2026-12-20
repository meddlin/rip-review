import { describe, expect, it } from 'vitest'
import { episodeRanges, incomingExtras, seasonOverview, type NasShow } from '../src/lib/nas'

const SHOW = 'Avatar - The Last Airbender (2005)'
const ep = (n: number, name: string) => `Avatar - The Last Airbender - S01E${String(n).padStart(2, '0')} - ${name}.mkv`

// Book One as it was on the NAS after Blu-ray discs 1 and 2
const nas: NasShow = {
  name: SHOW,
  seasons: [
    { season: 1, episodes: Array.from({ length: 16 }, (_, i) => ({ episode: i + 1, file: ep(i + 1, `Episode ${i + 1}`) })) },
    { season: 2, episodes: [{ episode: 1, file: 'Avatar - The Last Airbender - S02E01 - The Avatar State.mkv' }] },
  ],
  extras: [{ folder: 'extras', files: ['S01 (E01-E08) Behind the Scenes Kung Fu Featurette.mkv'] }],
}
const tmdb = Array.from({ length: 20 }, (_, i) => ({ number: i + 1, name: `TMDb ${i + 1}` }))
const disc3 = [17, 18, 19, 20].map((n, i) => ({ rel: `Disc 3_t0${i + 5}.mkv`, dest: `${SHOW}/Season 01/${ep(n, `Episode ${n}`)}` }))

describe('seasonOverview', () => {
  it('lines up the NAS, this disc and TMDb for one season', () => {
    const lines = seasonOverview({ season: 1, show: nas, moves: disc3, tmdb })
    expect(lines).toHaveLength(20)
    expect(lines.filter((l) => l.status === 'nas').map((l) => l.episode)).toEqual([...Array(16).keys()].map((i) => i + 1))
    expect(lines.filter((l) => l.status === 'incoming').map((l) => l.episode)).toEqual([17, 18, 19, 20])
    expect(lines[16]).toEqual({ episode: 17, name: 'TMDb 17', nas: [], incoming: [{ rel: 'Disc 3_t05.mkv', file: ep(17, 'Episode 17') }], status: 'incoming' })
    expect(lines[0]).toMatchObject({ episode: 1, name: 'TMDb 1', nas: [ep(1, 'Episode 1')], incoming: [] })
  })
  it('flags episodes this disc would save a second time (the DVD numbering on a Blu-ray disc)', () => {
    const dvd = [9, 10, 11, 12].map((n, i) => ({ rel: `Disc 3_t0${i + 5}.mkv`, dest: `${SHOW}/Season 01/${ep(n, `DVD name ${n}`)}` }))
    const lines = seasonOverview({ season: 1, show: nas, moves: dvd, tmdb })
    expect(lines.filter((l) => l.status === 'both').map((l) => l.episode)).toEqual([9, 10, 11, 12])
    expect(lines.filter((l) => l.status === 'missing').map((l) => l.episode)).toEqual([17, 18, 19, 20])
    expect(lines[8].nas).toEqual([ep(9, 'Episode 9')])
  })
  it('works without TMDb (only what is on the NAS or this disc) and for a show not on the NAS', () => {
    expect(seasonOverview({ season: 1, show: null, moves: disc3 }).map((l) => [l.episode, l.status, l.name])).toEqual([
      [17, 'incoming', null],
      [18, 'incoming', null],
      [19, 'incoming', null],
      [20, 'incoming', null],
    ])
  })
  it("only counts this season's folder, and reads Specials as season 0", () => {
    const moves = [
      { rel: 'a.mkv', dest: `${SHOW}/Specials/Avatar - S00E02 - Unaired Pilot.mkv` },
      { rel: 'b.mkv', dest: `${SHOW}/extras/S01 (E17-E20) The Northern Air Temple - Commentary.mkv` },
      ...disc3,
    ]
    expect(seasonOverview({ season: 0, show: nas, moves }).map((l) => l.episode)).toEqual([2])
    expect(seasonOverview({ season: 2, show: nas, moves }).map((l) => [l.episode, l.status])).toEqual([[1, 'nas']])
  })
})

describe('incomingExtras', () => {
  it("lists this disc's files that go to a bonus-feature folder", () => {
    const moves = [...disc3, { rel: 'Disc 3_t13.mkv', dest: `${SHOW}/extras/S01 (E17-E20) Behind the Scenes with Avatar Cast & Crew.mkv` }]
    expect(incomingExtras(moves)).toEqual([{ rel: 'Disc 3_t13.mkv', folder: 'extras', file: 'S01 (E17-E20) Behind the Scenes with Avatar Cast & Crew.mkv' }])
  })
})

describe('episodeRanges', () => {
  it('joins runs of episode numbers', () => {
    expect(episodeRanges([9, 10, 11, 12])).toBe('E09–E12')
    expect(episodeRanges([3, 1, 2, 7, 9, 10])).toBe('E01–E03, E07, E09–E10')
    expect(episodeRanges([5])).toBe('E05')
    expect(episodeRanges([])).toBe('')
  })
})
