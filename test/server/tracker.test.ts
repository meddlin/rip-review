import { existsSync } from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useTempDir } from '../helpers'

const config = vi.hoisted(() => ({ stateDir: '' }))
vi.mock('../../src/server/config', () => ({ config }))

const tmp = useTempDir()
// The open database is kept in module state, so every test gets fresh modules and a fresh state folder.
let tracker: typeof import('../../src/server/tracker')
let history: typeof import('../../src/server/history')
const reload = async () => {
  vi.resetModules()
  tracker = await import('../../src/server/tracker')
  history = await import('../../src/server/history')
}
beforeEach(async () => {
  config.stateDir = path.join(tmp.path, 'state', 'rip-review')
  await reload()
})

const polar = { kind: 'movie', title: 'The Polar Express', year: '2004', format: 'bluray', status: 'to_rip' }
const add = (...items: Record<string, unknown>[]) => tracker.addTrackerItems(items)
const titles = () => tracker.listTracker().map((i) => i.title)

describe('tracker storage', () => {
  it('starts empty, with the database in the state folder', () => {
    expect(tracker.listTracker()).toEqual([])
    expect(existsSync(path.join(config.stateDir, 'state.db'))).toBe(true)
  })

  it('adds a title and returns it with its id and times', () => {
    const { added, skipped } = add(polar)
    expect(skipped).toEqual([])
    expect(added).toEqual([
      {
        id: 1,
        kind: 'movie',
        title: 'The Polar Express',
        year: '2004',
        edition: '',
        format: 'bluray',
        status: 'to_rip',
        issue: '',
        notes: '',
        createdAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/),
        updatedAt: added[0].createdAt,
      },
    ])
    expect(tracker.listTracker()).toEqual(added)
  })

  it('keeps the list after the app restarts', async () => {
    add(polar, { title: 'Heat', year: '1995', status: 'wanted' })
    await reload()
    expect(tracker.listTracker().map((i) => [i.title, i.status])).toEqual([
      ['The Polar Express', 'to_rip'],
      ['Heat', 'wanted'],
    ])
  })

  it('adds many titles at once, skipping ones already on the list or repeated in the batch', () => {
    add(polar)
    const { added, skipped } = add(
      { title: 'Heat', year: '1995' },
      { title: 'polar express' },
      { title: 'Paddington 2' },
      { title: 'Heat', year: '' },
    )
    expect(added.map((i) => i.title)).toEqual(['Heat', 'Paddington 2'])
    expect(skipped).toEqual([
      { name: 'polar express', reason: 'The Polar Express (2004) is already on the list (To rip)' },
      { name: 'Heat', reason: 'Heat (1995) is already on the list (To rip)' },
    ])
    expect(titles()).toEqual(['The Polar Express', 'Heat', 'Paddington 2'])
  })

  it('allows the same show once per season', () => {
    const office = { kind: 'tv', title: 'The Office', year: '2005' }
    const r = add({ ...office, edition: 'Season 1' }, { ...office, edition: 'Season 2' }, { ...office, edition: 'season 1' })
    expect(r.added.map((i) => i.edition)).toEqual(['Season 1', 'Season 2'])
    expect(r.skipped.map((s) => s.reason)).toEqual(['The Office (2005) · Season 1 is already on the list (To rip)'])
  })

  it('adds nothing when any title in the batch is invalid', () => {
    expect(() => add({ title: 'Heat' }, { title: 'Bad year', year: '95' }, { title: 'Up' })).toThrow('"Bad year": Year should be four digits')
    expect(() => add({ title: 'Heat' }, { title: '' })).toThrow('Row 2: Title is required.')
    expect(tracker.listTracker()).toEqual([])
  })

  it('reports a single invalid title without a row number', () => {
    expect(() => add({ title: 'The Polar Express', status: 'attention' })).toThrow(/^Say what needs attention on The Polar Express/)
  })

  it('refuses an empty, missing or oversized batch', () => {
    expect(() => tracker.addTrackerItems([])).toThrow('Nothing to add.')
    expect(() => tracker.addTrackerItems(undefined)).toThrow('Nothing to add.')
    expect(() => tracker.addTrackerItems({ title: 'Heat' })).toThrow('Nothing to add.')
    expect(() => tracker.addTrackerItems(Array.from({ length: 1001 }, (_, i) => ({ title: `Movie ${i}` })))).toThrow('Add at most 1000 titles at a time.')
  })

  it('stores text as text, never as SQL', () => {
    const title = `Robert'); DROP TABLE tracker;--`
    add({ title, notes: `"quoted" and 'single'` })
    expect(tracker.listTracker()[0]).toMatchObject({ title, notes: `"quoted" and 'single'` })
  })
})

describe('changing a title', () => {
  it('marks a rip as needing attention, then fixed', () => {
    const [item] = add(polar).added
    const flagged = tracker.updateTrackerItem(item.id, { status: 'attention', issue: 'Bonus features not detected' })
    expect(flagged).toMatchObject({ id: item.id, status: 'attention', issue: 'Bonus features not detected', title: 'The Polar Express', format: 'bluray' })
    const fixed = tracker.updateTrackerItem(item.id, { status: 'done' })
    expect(fixed).toMatchObject({ status: 'done', issue: '' })
    expect(tracker.listTracker()).toEqual([fixed])
  })

  it('needs a reason to mark something Needs attention', () => {
    const [item] = add(polar).added
    expect(() => tracker.updateTrackerItem(item.id, { status: 'attention' })).toThrow('Say what needs attention on The Polar Express')
    expect(tracker.listTracker()[0].status).toBe('to_rip')
  })

  it('changes only the fields given, and records when', async () => {
    const [item] = add({ ...polar, notes: 'Steelbook' }).added
    await new Promise((r) => setTimeout(r, 5))
    const changed = tracker.updateTrackerItem(item.id, { year: '2005' })
    expect(changed).toMatchObject({ title: 'The Polar Express', year: '2005', notes: 'Steelbook', format: 'bluray', createdAt: item.createdAt })
    expect(changed.updatedAt > item.updatedAt).toBe(true)
  })

  it('keeps the last-changed time when nothing actually changed', async () => {
    const [item] = add(polar).added
    await new Promise((r) => setTimeout(r, 5))
    expect(tracker.updateTrackerItem(item.id, { title: ' The Polar Express ', status: 'to_rip' })).toEqual(item)
  })

  it('cannot change the id or times', () => {
    const [item] = add(polar).added
    const changed = tracker.updateTrackerItem(item.id, { id: 50, createdAt: '1999-01-01', notes: 'x' })
    expect(changed).toMatchObject({ id: item.id, createdAt: item.createdAt, notes: 'x' })
  })

  it('refuses to turn one title into a copy of another', () => {
    const [, heat] = add(polar, { title: 'Heat', year: '1995', status: 'done' }).added
    expect(() => tracker.updateTrackerItem(heat.id, { title: 'The Polar Express', year: '2004' })).toThrow('The Polar Express (2004) is already on the list (To rip).')
    expect(tracker.listTracker()[1].title).toBe('Heat')
  })

  it('checks every change', () => {
    const [item] = add(polar).added
    expect(() => tracker.updateTrackerItem(item.id, { title: '' })).toThrow('Title is required.')
    expect(() => tracker.updateTrackerItem(item.id, { kind: 'music' })).toThrow('Unknown type')
    expect(() => tracker.updateTrackerItem(item.id, null)).toThrow('Nothing to change.')
    expect(() => tracker.updateTrackerItem(item.id, ['done'])).toThrow('Nothing to change.')
    expect(tracker.listTracker()).toEqual([item])
  })

  it('says so when the title is gone or the id is nonsense', () => {
    expect(() => tracker.updateTrackerItem(42, { status: 'done' })).toThrow('That title is no longer on the list')
    for (const id of ['1', 0, -1, 1.5, NaN, undefined]) expect(() => tracker.updateTrackerItem(id, { status: 'done' }), String(id)).toThrow('Unknown title.')
  })
})

describe('removing a title', () => {
  it('removes just that title', () => {
    const [a, b] = add(polar, { title: 'Heat' }).added
    expect(tracker.deleteTrackerItem(a.id)).toEqual({ deleted: true })
    expect(tracker.listTracker()).toEqual([b])
  })

  it('is not an error when the title is already gone (e.g. removed in another tab)', () => {
    const [a] = add(polar).added
    tracker.deleteTrackerItem(a.id)
    expect(tracker.deleteTrackerItem(a.id)).toEqual({ deleted: false })
  })

  it('rejects a nonsense id', () => {
    expect(() => tracker.deleteTrackerItem('1')).toThrow('Unknown title.')
  })

  it('never reuses the id of a removed title', () => {
    const [a] = add(polar).added
    tracker.deleteTrackerItem(a.id)
    expect(add({ title: 'Heat' }).added[0].id).toBe(a.id + 1)
  })
})

describe('shared state database', () => {
  it('lives next to the save history, which keeps working', () => {
    add(polar)
    history.recordSave({ kind: 'movie', label: 'POLAR', title: 'The Polar Express', year: '2004', tmdb_id: null, mb_albumid: null, nas_path: '/mnt/nas/movies/x' })
    expect(history.savesForLabel('POLAR')).toHaveLength(1)
    expect(titles()).toEqual(['The Polar Express'])
  })

  it('adds the tracker to a state.db made by an older version, keeping its history', async () => {
    // An older rip-review only had the saves table
    const { mkdirSync } = await import('node:fs')
    mkdirSync(config.stateDir, { recursive: true })
    const old = new DatabaseSync(path.join(config.stateDir, 'state.db'))
    old.exec(`CREATE TABLE saves (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, label TEXT, title TEXT NOT NULL,
      year TEXT NOT NULL DEFAULT '', tmdb_id TEXT, mb_albumid TEXT, nas_path TEXT NOT NULL, saved_at TEXT NOT NULL DEFAULT (datetime('now')))`)
    old.prepare("INSERT INTO saves (kind, label, title, nas_path) VALUES ('movie', 'HEAT', 'Heat', '/mnt/nas/movies/Heat')").run()
    old.close()

    expect(tracker.listTracker()).toEqual([])
    add(polar)
    expect(history.savesForLabel('HEAT').map((s) => s.title)).toEqual(['Heat'])
    expect(titles()).toEqual(['The Polar Express'])
  })

  it('waits up to 5 seconds for another connection’s lock instead of failing at once', async () => {
    const { stateDb } = await import('../../src/server/db')
    expect(stateDb().prepare('PRAGMA busy_timeout').get()).toEqual({ timeout: 5000 })
  })

  it('fails cleanly while another program holds a write lock, and works again after', async () => {
    const { stateDb } = await import('../../src/server/db')
    add(polar)
    stateDb().exec('PRAGMA busy_timeout = 0') // fail at once instead of waiting 5 s
    const other = new DatabaseSync(path.join(config.stateDir, 'state.db'))
    other.exec('BEGIN IMMEDIATE')
    expect(() => add({ title: 'Heat' })).toThrow(/locked/i)
    other.exec('ROLLBACK')
    other.close()
    add({ title: 'Heat' })
    expect(titles()).toEqual(['The Polar Express', 'Heat'])
  })
})
