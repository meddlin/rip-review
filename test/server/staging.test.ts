import { promises as fs } from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { backdate, makeFiles, useTempDir } from '../helpers'

const config = vi.hoisted(() => ({ completed: '', musicStaging: '', busyDirs: [] as string[], settleMinutes: 10 }))
vi.mock('../../src/server/config', () => ({ config }))
const { probe } = vi.hoisted(() => ({ probe: vi.fn() }))
vi.mock('../../src/server/probe', () => ({ probe }))

import { armBusyOnDisk, deleteWorkItem, listAlbumRips, listVideoRips, listWorkItems, readAlbum, videoFiles, workItemPath } from '../../src/server/staging'

const tmp = useTempDir()
const decode = (id: string) => Buffer.from(id, 'base64url').toString('utf8')

beforeEach(() => {
  config.completed = path.join(tmp.path, 'completed')
  config.musicStaging = path.join(tmp.path, 'music')
  config.busyDirs = [path.join(tmp.path, 'raw'), path.join(tmp.path, 'transcode')]
  probe.mockReset()
})

describe('listVideoRips', () => {
  it('lists rip folders by kind, with size, video count and whether they have settled', async () => {
    await makeFiles(config.completed, {
      'movies/Heat (1995)/Heat (1995).mkv': 'x'.repeat(100),
      'movies/Heat (1995)/extras/title_t01.mkv': 'x'.repeat(20),
      'movies/Heat (1995)/notes.log': 'x'.repeat(5),
      'movies/.partial/title_t00.mkv': '',
      'tv/Avatar Disc 2/title_t00.mkv': '',
      'unidentified/DISC_1/title_t00.mkv': '',
      'other/ignored/title_t00.mkv': '',
    })
    await backdate(path.join(config.completed, 'movies/Heat (1995)'), 60)

    const rips = await listVideoRips()
    expect(rips.map((r) => [r.kind, r.name, decode(r.id), r.settled])).toEqual([
      ['movies', 'Heat (1995)', 'movies/Heat (1995)', true],
      ['tv', 'Avatar Disc 2', 'tv/Avatar Disc 2', false],
      ['unidentified', 'DISC_1', 'unidentified/DISC_1', false],
    ])
    expect(rips[0]).toMatchObject({ folder: path.join(config.completed, 'movies/Heat (1995)'), size: 125, fileCount: 3, videoCount: 2 })
  })
  it('reports the file written last and how long the rip has been quiet', async () => {
    await makeFiles(config.completed, { 'movies/Polar Express/title_t00.mkv': 'x'.repeat(40), 'movies/Polar Express/title_t01.mkv': 'x'.repeat(7) })
    const folder = path.join(config.completed, 'movies/Polar Express')
    await backdate(folder, 4)
    const when = new Date(Date.now() - 3 * 60_000)
    await fs.utimes(path.join(folder, 'title_t01.mkv'), when, when)
    const [rip] = await listVideoRips()
    expect(rip).toMatchObject({ settled: false, size: 47, fileCount: 2, latest: { rel: 'title_t01.mkv', size: 7 } })
    expect(rip.quietMs).toBeGreaterThanOrEqual(3 * 60_000 - 1000)
    expect(rip.quietMs).toBeLessThan(3 * 60_000 + 5000)
  })
  it('returns nothing when staging is empty', async () => {
    expect(await listVideoRips()).toEqual([])
  })
})

describe('videoFiles', () => {
  it('lists video files relative to the rip, with / separators, in natural order', async () => {
    const folder = path.join(tmp.path, 'rip')
    await makeFiles(folder, ['Heat (1995).mkv', 'extras/title_t10.mkv', 'extras/title_t2.mkv', 'cover.jpg'])
    expect(await videoFiles(folder)).toEqual(['extras/title_t2.mkv', 'extras/title_t10.mkv', 'Heat (1995).mkv'])
  })
})

describe('listAlbumRips', () => {
  it('finds every folder of tracks, skipping abcde work folders, hidden folders and loose files', async () => {
    await makeFiles(config.musicStaging, [
      'Pink Floyd/The Wall/01 - In the Flesh.flac',
      'Pink Floyd/The Wall/02 - The Thin Ice.flac',
      'Pink Floyd/The Wall/cover.jpg',
      'Pink Floyd/Animals/01 - Pigs on the Wing.flac',
      'abcde.1a2b3c/track01.wav',
      '.hidden/x.flac',
      'loose.flac',
    ])
    await backdate(path.join(config.musicStaging, 'Pink Floyd/Animals'), 60)
    const albums = await listAlbumRips()
    expect(albums.map((a) => [a.rel, decode(a.id), a.trackCount, a.settled])).toEqual([
      ['Pink Floyd/Animals', 'Pink Floyd/Animals', 1, true],
      ['Pink Floyd/The Wall', 'Pink Floyd/The Wall', 2, false],
    ])
    expect(albums[1].dir).toBe(path.join(config.musicStaging, 'Pink Floyd/The Wall'))
    expect(albums[1]).toMatchObject({ fileCount: 3, size: 0 })
  })
  it('returns nothing when music staging is missing', async () => {
    expect(await listAlbumRips()).toEqual([])
  })
})

describe('readAlbum', () => {
  it('reads tracks and the album tags with ffprobe', async () => {
    const dir = path.join(tmp.path, 'The Wall')
    await makeFiles(dir, ['01 - In the Flesh.flac', '02.flac', 'cover.jpg'])
    const tags: Record<string, { duration: number | null; tags: Record<string, string> }> = {
      '01 - In the Flesh.flac': {
        duration: 199.5,
        tags: { title: 'In the Flesh?', track: '1/26', disc: '1/2', album_artist: 'Pink Floyd', album: 'The Wall', date: '1979-11-30', musicbrainz_albumid: 'abc' },
      },
      '02.flac': { duration: null, tags: { tracknumber: '2' } },
    }
    probe.mockImplementation(async (p: string) => tags[path.basename(p)])
    expect(await readAlbum(dir)).toEqual({
      tracks: [
        { file: '01 - In the Flesh.flac', title: 'In the Flesh?', track: 1, disc: 1, length: 199.5 },
        { file: '02.flac', title: '02.flac', track: 2, disc: null, length: null },
      ],
      artist: 'Pink Floyd',
      album: 'The Wall',
      year: '1979',
      mbAlbumId: 'abc',
    })
    expect(probe).toHaveBeenCalledTimes(2)
  })
  it('falls back to other tag spellings', async () => {
    const dir = path.join(tmp.path, 'album')
    await makeFiles(dir, ['01.mp3'])
    probe.mockResolvedValue({ duration: 10, tags: { artist: 'Artist', year: '2001', 'musicbrainz album id': 'xyz' } })
    expect(await readAlbum(dir)).toMatchObject({ artist: 'Artist', album: '', year: '2001', mbAlbumId: 'xyz' })
  })
})

describe('armBusyOnDisk', () => {
  it('is busy while ARM has files in its raw or transcode folders', async () => {
    expect(await armBusyOnDisk()).toBe(false)
    await fs.mkdir(config.busyDirs[0])
    expect(await armBusyOnDisk()).toBe(false)
    await makeFiles(config.busyDirs[1], ['Heat/title_t00.mkv'])
    expect(await armBusyOnDisk()).toBe(true)
  })
})

describe('listWorkItems', () => {
  it("lists each top-level item in ARM's working folders that holds a file, with size and whether it has settled", async () => {
    await makeFiles(config.busyDirs[0], { 'Heat_123/title_t00.mkv': 'x'.repeat(50), 'Heat_123/title_t01.mkv': 'x'.repeat(10), 'stray.mkv': 'x'.repeat(7) })
    await fs.mkdir(path.join(config.busyDirs[0], 'empty/nested'), { recursive: true })
    await makeFiles(config.busyDirs[1], ['Avatar/title_t00.mkv'])
    await backdate(path.join(config.busyDirs[0], 'Heat_123'), 60)

    const items = await listWorkItems()
    expect(items.map((i) => [i.area, i.name, i.size, i.settled])).toEqual([
      ['raw', 'Heat_123', 60, true],
      ['raw', 'stray.mkv', 7, false],
      ['transcode', 'Avatar', 0, false],
    ])
    expect(decode(items[0].id)).toBe(path.join(config.busyDirs[0], 'Heat_123'))
    expect(items[0].path).toBe(path.join(config.busyDirs[0], 'Heat_123'))
  })
  it('returns nothing when the working folders are missing', async () => {
    expect(await listWorkItems()).toEqual([])
  })
})

describe('workItemPath', () => {
  const id = (p: string) => Buffer.from(p, 'utf8').toString('base64url')
  it('accepts only direct children of the working folders', () => {
    const ok = path.join(config.busyDirs[0], 'Heat_123')
    expect(workItemPath(id(ok))).toBe(ok)
    for (const bad of [
      config.busyDirs[0],
      path.join(config.busyDirs[0], 'Heat_123/title_t00.mkv'),
      path.join(config.busyDirs[0], '..'),
      path.join(config.busyDirs[0], '../completed'),
      path.join(config.completed, 'movies'),
      '/etc/passwd',
    ]) {
      expect(() => workItemPath(id(bad)), bad).toThrow(/working folders/)
    }
  })
})

describe('deleteWorkItem', () => {
  it('deletes a settled leftover and leaves the rest', async () => {
    await makeFiles(config.busyDirs[0], ['Heat_123/title_t00.mkv', 'Other/title_t00.mkv'])
    await backdate(config.busyDirs[0], 60)
    const [heat] = await listWorkItems()
    await deleteWorkItem(heat.id)
    expect(await fs.readdir(config.busyDirs[0])).toEqual(['Other'])
  })
  it("refuses while anything in ARM's working folders is still being written", async () => {
    await makeFiles(config.busyDirs[0], ['Heat_123/title_t00.mkv'])
    await backdate(config.busyDirs[0], 60)
    await makeFiles(config.busyDirs[1], ['Heat/title_t00.mkv']) // e.g. HandBrake transcoding from raw
    const [heat] = await listWorkItems()
    await expect(deleteWorkItem(heat.id)).rejects.toThrow('ARM is still writing transcode/Heat')
    expect(await fs.readdir(config.busyDirs[0])).toEqual(['Heat_123'])
  })
  it('refuses an item that is gone or empty', async () => {
    await fs.mkdir(path.join(config.busyDirs[0], 'empty'), { recursive: true })
    const id = (p: string) => Buffer.from(p, 'utf8').toString('base64url')
    await expect(deleteWorkItem(id(path.join(config.busyDirs[0], 'empty')))).rejects.toThrow(/no longer/)
    await expect(deleteWorkItem(id(path.join(config.busyDirs[0], 'gone')))).rejects.toThrow(/no longer/)
  })
})

describe('listWorkItems: write activity', () => {
  it('reports what ARM is writing: file count, the newest file and how long since anything changed', async () => {
    await makeFiles(config.busyDirs[0], { 'Polar Express/title_t00.mkv': 'x'.repeat(30), 'Polar Express/title_t01.mkv': 'x'.repeat(5) })
    await backdate(path.join(config.busyDirs[0], 'Polar Express/title_t00.mkv'), 2)
    await makeFiles(config.busyDirs[1], { 'loose.mkv': 'x'.repeat(9) })
    const items = await listWorkItems()
    expect(items.map((w) => [w.area, w.name, w.size, w.fileCount, w.latest?.rel, w.settled])).toEqual([
      ['raw', 'Polar Express', 35, 2, 'title_t01.mkv', false],
      ['transcode', 'loose.mkv', 9, 1, 'loose.mkv', false],
    ])
    expect(items[0].quietMs).toBeLessThan(60_000)
  })
})
