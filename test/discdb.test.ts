import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { cleanEpisodeName, extraFolderFor, isConfident, parseDuration, rankDiscs, type DdbMedia, type RipFile } from '../src/lib/discdb'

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
