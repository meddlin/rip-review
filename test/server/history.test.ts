import { existsSync } from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useTempDir } from '../helpers'

const config = vi.hoisted(() => ({ stateDir: '' }))
vi.mock('../../src/server/config', () => ({ config }))

const tmp = useTempDir()
// The open database is kept in module state, so every test gets a fresh module and state folder.
let history: typeof import('../../src/server/history')
beforeEach(async () => {
  config.stateDir = path.join(tmp.path, 'state', 'rip-review')
  vi.resetModules()
  history = await import('../../src/server/history')
})

const save = (over: Partial<Parameters<typeof import('../../src/server/history').recordSave>[0]> = {}) => ({
  kind: 'movie' as const,
  label: 'HEAT_DISC_1',
  title: 'Heat',
  year: '1995',
  tmdb_id: '949',
  mb_albumid: null,
  nas_path: '/mnt/nas/movies/Heat (1995) [tmdbid-949]',
  ...over,
})

describe('save history', () => {
  it('creates the database in the state folder', () => {
    expect(history.recentSaves()).toEqual([])
    expect(existsSync(path.join(config.stateDir, 'state.db'))).toBe(true)
  })

  it('finds earlier saves of the same disc label', () => {
    history.recordSave(save())
    history.recordSave(save({ label: 'OTHER_DISC', title: 'Other' }))
    history.recordSave(save({ title: 'Heat (again)' }))
    const saves = history.savesForLabel('HEAT_DISC_1')
    expect(saves.map((s) => s.title).sort()).toEqual(['Heat', 'Heat (again)'])
    expect(saves[0]).toMatchObject({ kind: 'movie', label: 'HEAT_DISC_1', year: '1995', tmdb_id: '949', mb_albumid: null })
    expect(saves[0].saved_at).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/)
  })

  it('never matches saves without a label', () => {
    history.recordSave(save({ kind: 'music', label: null, title: 'The Wall', mb_albumid: 'abc' }))
    expect(history.savesForLabel('')).toEqual([])
  })

  it('lists the most recent saves first', () => {
    for (const title of ['One', 'Two', 'Three']) history.recordSave(save({ title }))
    expect(history.recentSaves(2).map((s) => s.title)).toEqual(['Three', 'Two'])
  })
})
