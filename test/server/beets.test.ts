import { promises as fs } from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makeFiles, useTempDir } from '../helpers'

const config = vi.hoisted(() => ({ beet: 'beet', stateDir: '', musicStaging: '', musicFlacDir: '', musicMp3Dir: '' }))
vi.mock('../../src/server/config', () => ({ config }))
// beet itself is replaced; path checks stay real
const proc = vi.hoisted(() => ({ run: vi.fn() }))
vi.mock('../../src/server/util', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../src/server/util')>()), ...proc }))

import * as beets from '../../src/server/beets'

const tmp = useTempDir()
const SEP = '\u001f'
const FORMAT = ['$id', '$albumartist', '$album', '$year', '$mb_albumid', '$path'].join(SEP)
const ok = (stdout = '', stderr = '') => ({ code: 0, stdout, stderr })
const failed = (stderr: string) => ({ code: 1, stdout: '', stderr })
const albumLine = (id: string, artist: string, album: string, year: string, mbid: string, p: string) => [id, artist, album, year, mbid, p].join(SEP)
/** The beet arguments of the n-th call. */
const beetArgs = (n = 0) => proc.run.mock.calls[n][1] as string[]

beforeEach(() => {
  config.stateDir = path.join(tmp.path, 'state')
  config.musicStaging = path.join(tmp.path, 'staging')
  config.musicFlacDir = path.join(tmp.path, 'music-flac')
  config.musicMp3Dir = path.join(tmp.path, 'music')
  proc.run.mockReset()
  proc.run.mockResolvedValue(ok())
})

describe('listing the library', () => {
  it('parses beet ls output and blanks unknown years', async () => {
    proc.run.mockResolvedValue(ok([
      albumLine('12', 'Pink Floyd', 'The Wall', '1979', 'mb-wall', '/mnt/nas/music-flac/Pink Floyd/The Wall'),
      albumLine('13', 'Unknown', 'Demo', '0000', '', '/mnt/nas/music-flac/Unknown/Demo'),
      '',
    ].join('\n')))
    expect(await beets.libraryAlbums('  pink   floyd ')).toEqual([
      { id: '12', albumartist: 'Pink Floyd', album: 'The Wall', year: '1979', mbAlbumId: 'mb-wall', path: '/mnt/nas/music-flac/Pink Floyd/The Wall' },
      { id: '13', albumartist: 'Unknown', album: 'Demo', year: '', mbAlbumId: '', path: '/mnt/nas/music-flac/Unknown/Demo' },
    ])
    expect(proc.run).toHaveBeenCalledWith('beet', ['ls', '-a', '-f', FORMAT, 'pink', 'floyd'], { timeoutMs: 30 * 60_000 })
  })
  it('lists everything for a blank search', async () => {
    await beets.libraryAlbums('   ')
    expect(beetArgs()).toEqual(['ls', '-a', '-f', FORMAT])
  })
  it('looks albums up by MusicBrainz id', async () => {
    await beets.albumsByMbid('mb-wall')
    expect(beetArgs()).toEqual(['ls', '-a', '-f', FORMAT, 'mb_albumid:mb-wall'])
  })
  it('fails when beet ls fails', async () => {
    proc.run.mockResolvedValue(failed('library.db: unable to open'))
    await expect(beets.libraryAlbums()).rejects.toThrow('beet ls failed: library.db: unable to open')
  })
})

describe('albumById', () => {
  it('only accepts numeric ids', async () => {
    await expect(beets.albumById('12; rm -rf /')).rejects.toThrow('Bad album id')
    expect(proc.run).not.toHaveBeenCalled()
  })
  it('says when the album is gone', async () => {
    await expect(beets.albumById('99')).rejects.toThrow('Album not found in the beets library.')
    expect(beetArgs()).toContain('id:99')
  })
})

describe('importAlbum', () => {
  const album = () => path.join(config.musicStaging, 'Pink Floyd', 'The Wall')

  it('imports the chosen release with the no-questions overlay', async () => {
    await makeFiles(album(), ['01.flac', '02.flac', 'cover.jpg'])
    // beets moves the tracks out of staging and prints coloured output
    proc.run.mockImplementation(async () => {
      await fs.rm(path.join(album(), '01.flac'))
      await fs.rm(path.join(album(), '02.flac'))
      return ok('\x1b[32mTagging:\x1b[0m Pink Floyd - The Wall\n')
    })
    expect(await beets.importAlbum(album(), 'mb-wall')).toBe('Tagging: Pink Floyd - The Wall\n')
    const overlay = path.join(config.stateDir, 'beets-overlay.yaml')
    expect(beetArgs()).toEqual(['-c', overlay, 'import', '-S', 'mb-wall', album()])
    const yaml = await fs.readFile(overlay, 'utf8')
    expect(yaml).toContain('quiet: yes')
    expect(yaml).toContain('strong_rec_thresh: 1.0')
  })
  it('imports as-is when no release was chosen', async () => {
    await fs.mkdir(album(), { recursive: true })
    await beets.importAlbum(album(), null)
    expect(beetArgs().slice(2)).toEqual(['import', '-A', album()])
  })
  it('fails when beets left the tracks behind', async () => {
    await makeFiles(album(), ['01.flac'])
    proc.run.mockResolvedValue(ok('Skipping: already in library'))
    await expect(beets.importAlbum(album(), 'mb-wall')).rejects.toThrow(/did not import the album[\s\S]*already in library/)
  })
  it('refuses folders outside music staging', async () => {
    await expect(beets.importAlbum(config.musicFlacDir, null)).rejects.toThrow(/outside/)
    expect(proc.run).not.toHaveBeenCalled()
  })
})

describe('changing albums', () => {
  it('only lets the editable fields through', async () => {
    await beets.modifyAlbum('12', { album: 'The Wall', genre: 'Rock', path: '/etc', comments: 'x' })
    expect(beetArgs()).toEqual(['modify', '-y', '-a', 'id:12', 'album=The Wall', 'genre=Rock'])
  })
  it('does nothing when no editable field is given', async () => {
    expect(await beets.modifyAlbum('12', { path: '/etc' })).toBe('')
    expect(proc.run).not.toHaveBeenCalled()
  })
  it('fails when beet modify fails', async () => {
    proc.run.mockResolvedValue(failed('error: no matching albums'))
    await expect(beets.modifyAlbum('12', { album: 'x' })).rejects.toThrow('error: no matching albums')
  })
  it('re-matches an album against another release', async () => {
    await beets.rematchAlbum('12', 'mb-other')
    expect(beetArgs().slice(2)).toEqual(['import', '-L', '-S', 'mb-other', 'album_id:12'])
    expect(beetArgs()[0]).toBe('-c')
  })
})

describe('MP3 copies', () => {
  it('converts albums that have no MP3 copy yet', async () => {
    await beets.syncMp3(['mb_albumid:mb-wall'])
    expect(beetArgs()).toEqual(['convert', '-y', '-a', 'mb_albumid:mb-wall'])
    proc.run.mockResolvedValue(failed('ffmpeg not found'))
    await expect(beets.syncMp3()).rejects.toThrow('beet convert failed: ffmpeg not found')
  })

  it('removes an album\'s MP3 folder, and its artist folder once empty', async () => {
    await makeFiles(config.musicMp3Dir, ['Pink Floyd/The Wall/01.mp3', 'Pink Floyd/Animals/01.mp3', 'Muse/Absolution/01.mp3'])
    await beets.removeMp3Copy(path.join(config.musicFlacDir, 'Pink Floyd', 'The Wall'))
    expect((await fs.readdir(path.join(config.musicMp3Dir, 'Pink Floyd'))).sort()).toEqual(['Animals'])
    await beets.removeMp3Copy(path.join(config.musicFlacDir, 'Muse', 'Absolution'))
    expect((await fs.readdir(config.musicMp3Dir)).sort()).toEqual(['Pink Floyd'])
  })

  it('leaves the MP3 library alone for paths outside the FLAC library', async () => {
    await makeFiles(config.musicMp3Dir, ['Pink Floyd/The Wall/01.mp3'])
    await beets.removeMp3Copy(config.musicFlacDir)
    await beets.removeMp3Copy(path.join(tmp.path, 'elsewhere', 'Pink Floyd'))
    await beets.removeMp3Copy(path.join(config.musicFlacDir, '..', 'music', 'Pink Floyd'))
    expect(await fs.readdir(path.join(config.musicMp3Dir, 'Pink Floyd', 'The Wall'))).toEqual(['01.mp3'])
  })

  it('rebuilds one album\'s MP3 copy from scratch', async () => {
    await makeFiles(config.musicMp3Dir, ['Pink Floyd/The Wall/01.mp3'])
    const flacPath = path.join(config.musicFlacDir, 'Pink Floyd', 'The Wall')
    proc.run.mockImplementation(async (_cmd: string, args: string[]) =>
      args[0] === 'ls' ? ok(albumLine('12', 'Pink Floyd', 'The Wall', '1979', 'mb-wall', flacPath)) : ok('converted'))
    expect(await beets.rebuildMp3('12')).toBe('converted')
    expect(beetArgs(1)).toEqual(['convert', '-y', '-a', 'id:12'])
    await expect(fs.access(path.join(config.musicMp3Dir, 'Pink Floyd'))).rejects.toThrow()
  })
})
