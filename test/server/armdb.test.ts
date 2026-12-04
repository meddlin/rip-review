import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useTempDir } from '../helpers'

const config = vi.hoisted(() => ({ musicStaging: '' }))
vi.mock('../../src/server/config', () => ({ config }))

import { armJobForFolder } from '../../src/server/armdb'

const tmp = useTempDir()
const HEAT = '/home/arm/media/completed/movies/Heat (1995)'

type Row = Partial<Record<'path' | 'label' | 'title' | 'title_manual' | 'year' | 'year_manual' | 'video_type' | 'imdb_id' | 'disctype', string | null>>

/** A copy of the columns of ARM's job table that rip-review reads. */
function makeArmDb(file: string, rows: Row[]) {
  mkdirSync(path.dirname(file), { recursive: true })
  const db = new DatabaseSync(file)
  db.exec(`CREATE TABLE job (job_id INTEGER PRIMARY KEY, path TEXT, label TEXT, title TEXT, title_manual TEXT,
    year TEXT, year_manual TEXT, video_type TEXT, imdb_id TEXT, disctype TEXT)`)
  const insert = db.prepare('INSERT INTO job (path, label, title, title_manual, year, year_manual, video_type, imdb_id, disctype) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
  for (const r of rows) insert.run(r.path ?? null, r.label ?? null, r.title ?? null, r.title_manual ?? null, r.year ?? null, r.year_manual ?? null, r.video_type ?? null, r.imdb_id ?? null, r.disctype ?? null)
  db.close()
}

beforeEach(() => {
  config.musicStaging = path.join(tmp.path, 'music')
  vi.stubEnv('ARM_DB_FILE', path.join(tmp.path, 'arm.db'))
})

describe('armJobForFolder', () => {
  it('reads the newest job for a folder, ignoring trailing slashes', () => {
    makeArmDb(path.join(tmp.path, 'arm.db'), [
      { path: `${HEAT}/`, label: 'HEAT', title: 'heat' },
      { path: HEAT, label: 'HEAT_DISC_1', title: 'Heat', year: '1995', video_type: 'movie', imdb_id: 'tt0113277', disctype: 'bluray' },
    ])
    expect(armJobForFolder(`${HEAT}/`)).toEqual({ label: 'HEAT_DISC_1', title: 'Heat', year: '1995', videoType: 'movie', imdbId: 'tt0113277', discType: 'bluray' })
  })

  it('prefers titles and years corrected by hand, and treats "None" as blank', () => {
    makeArmDb(path.join(tmp.path, 'arm.db'), [
      { path: HEAT, label: 'None', title: 'heat', title_manual: 'Heat', year: '1995', year_manual: 'None', video_type: 'None' },
    ])
    expect(armJobForFolder(HEAT)).toEqual({ label: '', title: 'Heat', year: '1995', videoType: '', imdbId: '', discType: '' })
  })

  it('returns null for an unknown folder or a missing database', () => {
    makeArmDb(path.join(tmp.path, 'arm.db'), [{ path: HEAT, title: 'Heat' }])
    expect(armJobForFolder('/home/arm/media/completed/movies/Other')).toBeNull()
    vi.stubEnv('ARM_DB_FILE', path.join(tmp.path, 'missing.db'))
    expect(armJobForFolder(HEAT)).toBeNull()
  })

  it('finds ARM\'s database next to the music folder by default', () => {
    vi.stubEnv('ARM_DB_FILE', undefined)
    makeArmDb(path.join(tmp.path, 'db', 'arm.db'), [{ path: HEAT, title: 'Heat' }])
    expect(armJobForFolder(HEAT)?.title).toBe('Heat')
  })
})
