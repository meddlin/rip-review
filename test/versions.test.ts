import { describe, expect, it } from 'vitest'
import { planVideoSave, type VideoSaveInput } from '../src/lib/plan'
import { alignVersions, partInDiscLabel, renamesForFolder, splitPart, unlabelledCopies, versionOf } from '../src/lib/versions'

const LOTR = 'The Lord of the Rings - The Fellowship of the Ring (2001)'
const HEAT = 'Heat (1995) [tmdbid-949]'

describe('reading versions from file names', () => {
  it('finds the label and part', () => {
    expect(versionOf(`${LOTR}.mkv`, LOTR)).toMatchObject({ label: '', part: null })
    expect(versionOf(`${LOTR} - Extended Version - part2.mkv`, LOTR)).toMatchObject({ label: 'Extended Version', part: 2 })
    expect(versionOf(`${LOTR} - part1.mkv`, LOTR)).toMatchObject({ label: '', part: 1 })
    expect(versionOf('Heat (1995) [4K].mkv', 'Heat (1995)')).toMatchObject({ label: '4K', part: null })
  })
  it('reads names with and without the folder\'s tag', () => {
    expect(versionOf('Heat (1995) - 4K.mkv', HEAT)).toMatchObject({ label: '4K' })
    expect(versionOf(`${HEAT} - 4K.mkv`, HEAT)).toMatchObject({ label: '4K' })
    expect(unlabelledCopies(['Heat (1995).mkv', `${HEAT} - 4K.mkv`, 'Heat (1995).srt'], HEAT)).toEqual(['Heat (1995).mkv'])
  })
  it('leaves out files not named after the folder', () => {
    expect(versionOf('Heat_t00.mkv', HEAT)).toBeNull()
    expect(versionOf('Heat 2.mkv', 'Heat')).toBeNull()
    expect(versionOf('Heat (1995).nfo', HEAT)).toBeNull()
  })
  it('splits a part off a label', () => {
    expect(splitPart('Extended - part1')).toEqual({ label: 'Extended', part: 1 })
    expect(splitPart('Part 2')).toEqual({ label: '', part: 2 })
    expect(splitPart("Director's Cut")).toEqual({ label: "Director's Cut", part: null })
    expect(splitPart('Counterpart 2')).toEqual({ label: 'Counterpart 2', part: null })
  })
  it('spots a part at the end of a disc label', () => {
    expect(partInDiscLabel('LOTR_FELLOWSHIP_OF_THE_RING_P1')).toBe(1)
    expect(partInDiscLabel('SOME_MOVIE_PART_2')).toBe(2)
    expect(partInDiscLabel('TOP_GUN')).toBeNull()
    expect(partInDiscLabel('HEAT_DISC_2')).toBeNull() // usually the bonus disc
  })
})

describe('renaming the copies already there', () => {
  it('adds the folder\'s tag, with the files that belong to a video', () => {
    expect(alignVersions(['Heat (1995).en.srt', 'Heat (1995).mkv', 'Heat (1995) - 1080p.mkv', 'poster.jpg'], HEAT)).toEqual([
      { from: 'Heat (1995).en.srt', to: `${HEAT}.en.srt` },
      { from: 'Heat (1995).mkv', to: `${HEAT}.mkv` },
      { from: 'Heat (1995) - 1080p.mkv', to: `${HEAT} - 1080p.mkv` },
    ])
  })
  it('labels only the copy that has no label', () => {
    const files = [`${LOTR}.mkv`, `${LOTR}.nfo`, `${LOTR}-poster.jpg`, `${LOTR} - Extended - part1.mkv`]
    expect(alignVersions(files, LOTR, 'Theatrical')).toEqual([
      { from: `${LOTR}.mkv`, to: `${LOTR} - Theatrical.mkv` },
      { from: `${LOTR}.nfo`, to: `${LOTR} - Theatrical.nfo` },
      { from: `${LOTR}-poster.jpg`, to: `${LOTR} - Theatrical-poster.jpg` },
    ])
  })
  it('has nothing to do the second time', () => {
    const once = (files: string[]) => files.map((f) => alignVersions(files, HEAT, 'Theatrical').find((r) => r.from === f)?.to ?? f)
    const files = once(['Heat (1995).mkv', 'Heat (1995).srt'])
    expect(files).toEqual([`${HEAT} - Theatrical.mkv`, `${HEAT} - Theatrical.srt`])
    expect(alignVersions(files, HEAT, 'Theatrical')).toEqual([])
    expect(alignVersions([`${LOTR.toLowerCase()}.mkv`], LOTR)).toEqual([])
  })
  it('keeps versions together when the folder is renamed', () => {
    expect(renamesForFolder(['Heat (1995).mkv', 'Heat (1995) - 4K.mkv'], 'Heat (1995)', HEAT).map((r) => r.to)).toEqual([`${HEAT}.mkv`, `${HEAT} - 4K.mkv`])
    expect(renamesForFolder([`${HEAT}.mkv`, `${HEAT} - 4K.mkv`], HEAT, 'Heat (1995)').map((r) => r.to)).toEqual(['Heat (1995).mkv', 'Heat (1995) - 4K.mkv'])
    // A movie on its own keeps the short name
    expect(renamesForFolder(['Haet (1995).mkv', 'cover.jpg'], 'Haet (1995)', HEAT)).toEqual([{ from: 'Haet (1995).mkv', to: 'Heat (1995).mkv' }])
  })
})

describe('planVideoSave: a movie split over two discs', () => {
  const disc: VideoSaveInput = {
    type: 'movie', title: 'The Lord of the Rings: The Fellowship of the Ring', year: '2001', tmdbId: '120', includeTmdbId: true,
    versionLabel: 'Extended Version', part: 1, existingMovieFolder: LOTR, existingFiles: [`${LOTR}.mkv`], existingLabel: 'Theatrical',
    files: [{ rel: 'a_t00.mkv', role: 'main' }, { rel: 'a_t01.mkv', role: 'extra' }],
  }
  it('saves a part beside the copy on the NAS, which gets its label', () => {
    const p = planVideoSave(disc)
    expect(p).toMatchObject({ errors: [], warnings: [], renames: [{ from: `${LOTR}.mkv`, to: `${LOTR} - Theatrical.mkv` }] })
    expect(p.moves.map((m) => m.dest)).toEqual([`${LOTR}/${LOTR} - Extended Version - part1.mkv`, `${LOTR}/extras/Extended Version - part1 - a_t01.mkv`])
  })
  it('puts part 2 beside part 1', () => {
    const p = planVideoSave({ ...disc, part: 2, existingLabel: '', existingFiles: [`${LOTR} - Theatrical.mkv`, `${LOTR} - Extended Version - part1.mkv`] })
    expect(p).toMatchObject({ errors: [], warnings: [], renames: [] })
    expect(p.moves[0].dest).toBe(`${LOTR}/${LOTR} - Extended Version - part2.mkv`)
  })
  it('works without a version label or another copy', () => {
    const p = planVideoSave({ ...disc, versionLabel: '', existingMovieFolder: null, existingFiles: [], existingLabel: '' })
    expect(p.errors).toEqual([])
    expect(p.moves[0].dest).toBe(`${LOTR} [tmdbid-120]/${LOTR} [tmdbid-120] - part1.mkv`)
  })
  it('takes a part typed in the label', () => {
    expect(planVideoSave({ ...disc, versionLabel: 'Extended Version - part1', part: null }).moves).toEqual(planVideoSave(disc).moves)
    expect(planVideoSave({ ...disc, versionLabel: 'Extended Version - part1' }).errors).toEqual([expect.stringContaining('Leave the part number out')])
  })
  it('needs a label on the copy that has none', () => {
    expect(planVideoSave({ ...disc, existingLabel: ' ' }).errors).toEqual([expect.stringContaining('Give the copy already on the NAS a version label too')])
    expect(planVideoSave({ ...disc, existingLabel: 'extended version' }).errors).toEqual([expect.stringContaining('different version labels')])
    // Only a split movie needs it
    expect(planVideoSave({ ...disc, part: null, existingLabel: '' }).errors).toEqual([])
  })
  it('refuses a label another copy already has', () => {
    expect(planVideoSave({ ...disc, existingFiles: [`${LOTR}.mkv`, `${LOTR} - Theatrical.mkv`] }).errors).toEqual([`Can't rename the copy on the NAS: ${LOTR} - Theatrical.mkv already exists.`])
  })
  it('warns about what Jellyfin would not group or play', () => {
    const warnings = (over: Partial<VideoSaveInput>) => planVideoSave({ ...disc, existingLabel: '', ...over }).warnings
    expect(warnings({ part: 2, existingFiles: [`${LOTR} - Theatrical.mkv`] })).toEqual([expect.stringContaining("Part 1 of this version isn't on the NAS yet")])
    expect(warnings({ existingFiles: [`${LOTR} - Blu-ray - part1.mkv`, `${LOTR} - Blu-ray - part2.mkv`] })).toEqual([expect.stringContaining('Another version here is split')])
    expect(warnings({ existingFiles: ['poster.jpg', 'README'] })).toEqual([])
    expect(warnings({ existingFiles: ['LOTR_t00.mkv'] })).toEqual([expect.stringContaining("isn't named after its folder")])
  })
})
