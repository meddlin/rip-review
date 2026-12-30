import { promises as fs } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeFiles, useTempDir } from '../helpers'

const config = vi.hoisted(() => ({ moviesDir: '', tvDir: '', musicFlacDir: '', musicMp3Dir: '', requireNetworkMount: false }))
vi.mock('../../src/server/config', () => ({ config }))
// findmnt and rsync are stand-ins: only the program runners are replaced
const proc = vi.hoisted(() => ({ run: vi.fn(), runStreaming: vi.fn() }))
vi.mock('../../src/server/util', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../src/server/util')>()), ...proc }))

import { inPlaceConflicts, libraryIndex, mountProblems, moveFile, moveKeepingAudio, nextEpisode, renameInLibrary, reorganizeInPlace, scanMovies, scanShows, showExtras, type ShowEntry } from '../../src/server/library'
import type { VideoPlan } from '../../src/lib/plan'

const tmp = useTempDir()

beforeEach(async () => {
  config.moviesDir = path.join(tmp.path, 'movies')
  config.tvDir = path.join(tmp.path, 'tv')
  config.requireNetworkMount = false
  await fs.mkdir(config.moviesDir)
  await fs.mkdir(config.tvDir)
  proc.run.mockReset()
  proc.runStreaming.mockReset()
})

afterEach(() => {
  vi.restoreAllMocks()
})

// What Node throws on Linux for ESTALE: libuv has no name for errno 116.
function staleError(op: string, p: string) {
  return Object.assign(new Error(`Unknown system error -116: Unknown system error -116, ${op} '${p}'`), {
    errno: -116,
    code: 'Unknown system error -116',
  })
}

describe('scanMovies', () => {
  it('lists movie folders with their parsed names and video files', async () => {
    await makeFiles(config.moviesDir, [
      'Heat (1995) [tmdbid-949]/Heat (1995).mkv',
      'Heat (1995) [tmdbid-949]/Heat (1995) - 4K.mkv',
      'Heat (1995) [tmdbid-949]/poster.jpg',
      'Heat (1995) [tmdbid-949]/featurettes/The Making of HEAT.mkv',
      'The Matrix (1999)/The Matrix (1999).MP4',
      '.trash/old.mkv',
      'stray.mkv',
    ])
    const movies = (await scanMovies()).map((m) => ({ ...m, files: m.files.sort() }))
    expect(movies).toEqual([
      { name: 'Heat (1995) [tmdbid-949]', title: 'Heat', year: '1995', tmdbId: '949', files: ['Heat (1995) - 4K.mkv', 'Heat (1995).mkv'] },
      { name: 'The Matrix (1999)', title: 'The Matrix', year: '1999', tmdbId: null, files: ['The Matrix (1999).MP4'] },
    ])
  })
  it('returns nothing when the share is missing', async () => {
    config.moviesDir = path.join(tmp.path, 'not-mounted')
    expect(await scanMovies()).toEqual([])
  })
})

describe('scanShows', () => {
  it('lists seasons (Specials = 0) and their numbered episodes', async () => {
    const show = 'Avatar - The Last Airbender (2005)'
    await makeFiles(config.tvDir, [
      `${show}/Season 1/Avatar - The Last Airbender - S01E02 - The Avatar Returns.mkv`,
      `${show}/Season 1/Avatar - The Last Airbender - S01E01 - The Boy in the Iceberg.mkv`,
      `${show}/Season 1/Behind the scenes.mkv`,
      `${show}/Season 1/notes.txt`,
      `${show}/Season 02/Avatar - The Last Airbender - S02E01 - The Avatar State.mkv`,
      `${show}/Specials/Avatar - The Last Airbender - S00E01 - Unaired Pilot.mkv`,
      `${show}/extras/Making of.mkv`,
    ])
    const [entry] = await scanShows()
    expect(entry).toMatchObject({ name: show, title: 'Avatar - The Last Airbender', year: '2005', tmdbId: null })
    expect(entry.seasons.map((s) => [s.season, s.folder, s.episodes.map((e) => e.episode)])).toEqual([
      [0, 'Specials', [1]],
      [1, 'Season 1', [1, 2]],
      [2, 'Season 02', [1]],
    ])
  })
})

describe('showExtras', () => {
  it("lists the videos in a show's own bonus-feature folders, not its seasons or other folders", async () => {
    const show = 'Avatar - The Last Airbender (2005)'
    await makeFiles(config.tvDir, [
      `${show}/extras/S01 (E09-E16) Behind the Scenes - The Voices of Avatar.mkv`,
      `${show}/extras/S01 (E01-E08) Behind the Scenes Kung Fu Featurette.mkv`,
      `${show}/extras/poster.jpg`,
      `${show}/Featurettes/S01 (E09-E16) Ask the Creators Featurette.mkv`,
      `${show}/behind the scenes/notes.txt`,
      `${show}/Season 01/Avatar - The Last Airbender - S01E01 - The Boy in the Iceberg.mkv`,
      `${show}/Misc/Something.mkv`,
    ])
    expect(await showExtras(show)).toEqual([
      { folder: 'extras', files: ['S01 (E01-E08) Behind the Scenes Kung Fu Featurette.mkv', 'S01 (E09-E16) Behind the Scenes - The Voices of Avatar.mkv'] },
      { folder: 'Featurettes', files: ['S01 (E09-E16) Ask the Creators Featurette.mkv'] },
    ])
  })
  it('refuses a name outside the TV library', async () => {
    await expect(showExtras('../movies')).rejects.toThrow(/outside/)
  })
})

describe('nextEpisode', () => {
  const show = { seasons: [{ season: 1, folder: 'Season 01', episodes: [1, 2, 5].map((episode) => ({ file: '', episode })) }] } as ShowEntry
  it('continues after the highest episode already saved', () => {
    expect(nextEpisode(show, 1)).toBe(6)
  })
  it('starts at 1 for a new show or season', () => {
    expect(nextEpisode(undefined, 1)).toBe(1)
    expect(nextEpisode(show, 2)).toBe(1)
  })
})

describe('renameInLibrary', () => {
  it('renames inside the library, creating folders as needed', async () => {
    await makeFiles(config.moviesDir, ['Heat/Heat.mkv'])
    await renameInLibrary(config.moviesDir, path.join(config.moviesDir, 'Heat'), path.join(config.moviesDir, 'sub/Heat (1995)'))
    expect(await fs.readdir(path.join(config.moviesDir, 'sub/Heat (1995)'))).toEqual(['Heat.mkv'])
    expect(await fs.readdir(config.moviesDir)).toEqual(['sub'])
  })
  it('does nothing when the name is unchanged', async () => {
    await makeFiles(config.moviesDir, ['Heat/Heat.mkv'])
    const p = path.join(config.moviesDir, 'Heat')
    await expect(renameInLibrary(config.moviesDir, p, p)).resolves.toBeUndefined()
  })
  it('never overwrites', async () => {
    await makeFiles(config.moviesDir, ['A/a.mkv', 'B/b.mkv'])
    await expect(renameInLibrary(config.moviesDir, path.join(config.moviesDir, 'A'), path.join(config.moviesDir, 'B'))).rejects.toThrow('B already exists.')
    expect(await fs.readdir(path.join(config.moviesDir, 'A'))).toEqual(['a.mkv'])
  })
  it('never leaves the library', async () => {
    await makeFiles(config.moviesDir, ['A/a.mkv'])
    await expect(renameInLibrary(config.moviesDir, path.join(config.moviesDir, 'A'), path.join(tmp.path, 'elsewhere'))).rejects.toThrow(/outside/)
    await expect(renameInLibrary(config.moviesDir, path.join(tmp.path, 'x'), path.join(config.moviesDir, 'x'))).rejects.toThrow(/outside/)
  })
})

describe('libraryIndex', () => {
  it('lists movies with a video file and shows with the seasons that have episodes', async () => {
    await makeFiles(config.moviesDir, ['Heat (1995) [tmdbid-949]/Heat (1995).mkv', 'Empty Folder (2001)/poster.jpg'])
    await makeFiles(config.tvDir, [
      'The Office (2005)/Season 1/The Office - S01E01 - Pilot.mkv',
      'The Office (2005)/Season 2/notes.txt',
      'The Office (2005)/Season 3/The Office - S03E01 - Gay Witch Hunt.mkv',
      'Nothing Yet (2020)/Season 1/readme.txt',
    ])
    expect(await libraryIndex()).toEqual({
      movies: [{ name: 'Heat (1995) [tmdbid-949]', title: 'Heat', year: '1995', tmdbId: '949' }],
      shows: [{ name: 'The Office (2005)', title: 'The Office', year: '2005', tmdbId: null, seasons: [1, 3] }],
      problems: [],
    })
  })

  it('reports a share it cannot read instead of calling it empty, and still reads the other', async () => {
    await makeFiles(config.moviesDir, ['Heat (1995)/Heat (1995).mkv'])
    config.tvDir = path.join(tmp.path, 'not-mounted')
    const index = await libraryIndex()
    expect(index.movies).toEqual([{ name: 'Heat (1995)', title: 'Heat', year: '1995', tmdbId: null }])
    expect(index.shows).toBeNull()
    expect(index.problems).toEqual([`${config.tvDir} is not reachable (ENOENT).`])
  })

  it('reports a share that is not a mounted NAS share when one is required', async () => {
    config.requireNetworkMount = true
    proc.run.mockResolvedValue({ code: 0, stdout: 'apfs\n', stderr: '' })
    const index = await libraryIndex()
    expect(index).toMatchObject({ movies: null, shows: null })
    expect(index.problems).toHaveLength(2)
    expect(index.problems[0]).toContain(`${config.moviesDir} is not a mounted NAS share`)
  })

  it('reports a share that goes stale while being read', async () => {
    await makeFiles(config.tvDir, ['The Office (2005)/Season 1/The Office - S01E01.mkv'])
    const readdir = fs.readdir
    vi.spyOn(fs, 'readdir').mockImplementation(((p: string, ...rest: unknown[]) => {
      if (String(p).endsWith('Season 1')) return Promise.reject(staleError('scandir', String(p)))
      return (readdir as (...a: unknown[]) => unknown)(p, ...rest)
    }) as typeof fs.readdir)
    const index = await libraryIndex()
    expect(index.shows).toBeNull()
    expect(index.problems[0]).toContain(`The NAS share ${config.tvDir} has gone stale`)
    expect(index.movies).toEqual([])
  })
})

describe('mountProblems', () => {
  it('reports folders that cannot be read', async () => {
    const missing = path.join(tmp.path, 'missing')
    expect(await mountProblems([missing])).toEqual([`${missing} is not reachable (ENOENT).`])
    expect(proc.run).not.toHaveBeenCalled()
  })
  it('explains a stale share and how to remount it', async () => {
    vi.spyOn(fs, 'readdir').mockRejectedValueOnce(staleError('scandir', config.moviesDir))
    const [problem] = await mountProblems([config.moviesDir])
    expect(problem).toContain(`The NAS share ${config.moviesDir} has gone stale`)
    expect(problem).toContain(`sudo umount -f -l ${config.moviesDir} && sudo mount ${config.moviesDir}`)
  })
  it('accepts any readable folder when a network mount is not required', async () => {
    expect(await mountProblems([config.moviesDir])).toEqual([])
    expect(proc.run).not.toHaveBeenCalled()
  })
  it('accepts a NAS share', async () => {
    config.requireNetworkMount = true
    proc.run.mockResolvedValue({ code: 0, stdout: 'nfs4\n', stderr: '' })
    expect(await mountProblems([config.moviesDir])).toEqual([])
    expect(proc.run).toHaveBeenCalledWith('findmnt', ['-n', '-o', 'FSTYPE', '--target', config.moviesDir], { timeoutMs: 10_000 })
  })
  it('refuses a folder on the local disk', async () => {
    config.requireNetworkMount = true
    proc.run.mockResolvedValue({ code: 0, stdout: 'ext4\n', stderr: '' })
    const [problem] = await mountProblems([config.moviesDir])
    expect(problem).toContain('is not a mounted NAS share (found: ext4)')
    expect(problem).toContain('sudo mount -a')
  })
  it('refuses when the file system type is unknown', async () => {
    config.requireNetworkMount = true
    proc.run.mockResolvedValue({ code: 1, stdout: '', stderr: 'findmnt: not found' })
    expect(await mountProblems([config.moviesDir])).toEqual([expect.stringContaining('(found: local disk)')])
  })
})

describe('moveFile', () => {
  it('copies with rsync, creating the destination folder and reporting progress', async () => {
    const src = path.join(tmp.path, 'staging/title_t00.mkv')
    const dest = path.join(config.moviesDir, 'Heat (1995)/Heat (1995).mkv')
    proc.runStreaming.mockImplementation(async (_cmd: string, _args: string[], onLine: (l: string) => void) => {
      onLine('sending incremental file list')
      onLine('    243,394  42%  200.87MB/s    0:00:01')
      onLine('    579,500 100%  201.02MB/s    0:00:00 (xfr#1, to-chk=0/1)')
      return { code: 0, stdout: '', stderr: '' }
    })
    const progress: { bytes: number; pct: number; rate: number | null }[] = []
    await moveFile(src, dest, (p) => progress.push(p))
    expect(progress.map((p) => p.pct)).toEqual([42, 100])
    expect(progress[1]).toEqual({ bytes: 579500, pct: 100, rate: 201.02 * 1024 ** 2 })
    expect(proc.runStreaming).toHaveBeenCalledWith('rsync', ['-t', '--info=progress2', '--remove-source-files', src, dest], expect.any(Function))
    expect((await fs.stat(path.dirname(dest))).isDirectory()).toBe(true)
  })
  it('fails with rsync\'s error', async () => {
    proc.runStreaming.mockResolvedValue({ code: 23, stdout: '', stderr: 'rsync: write failed: No space left on device (28)\n' })
    await expect(moveFile('/a', path.join(tmp.path, 'b'), () => {})).rejects.toThrow('rsync failed (23): rsync: write failed: No space left on device (28)')
  })
  it('explains a share that went stale during the copy, naming the share', async () => {
    const dest = path.join(config.moviesDir, 'Heat (1995)/Heat (1995).mkv')
    proc.runStreaming.mockResolvedValue({
      code: 3,
      stdout: '',
      stderr: `rsync: [Receiver] change_dir#3 "${path.dirname(dest)}" failed: Stale file handle (116)\nrsync error: errors selecting input/output files, dirs (code 3) at main.c(855) [Receiver=3.5.0]\n`,
    })
    await expect(moveFile('/a', dest, () => {})).rejects.toThrow(`The NAS share ${config.moviesDir} has gone stale`)
  })
  it('explains a share that is stale before the copy starts', async () => {
    const dest = path.join(config.tvDir, 'Show (2005)/Season 01/Show - S01E01.mkv')
    vi.spyOn(fs, 'mkdir').mockRejectedValueOnce(staleError('mkdir', path.dirname(dest)))
    await expect(moveFile('/a', dest, () => {})).rejects.toThrow(`sudo umount -f -l ${config.tvDir} && sudo mount ${config.tvDir}`)
    expect(proc.runStreaming).not.toHaveBeenCalled()
  })
})

describe('moveKeepingAudio', () => {
  // ffprobe gives the length; a stand-in ffmpeg writes its output file (the last argument) and reports progress
  const ffmpegWrites = (contents: string, { code = 0, stderr = '' } = {}) => {
    proc.run.mockResolvedValue({ code: 0, stdout: JSON.stringify({ format: { duration: '100' } }), stderr: '' })
    proc.runStreaming.mockImplementation(async (_cmd: string, args: string[], onLine: (l: string) => void) => {
      await fs.writeFile(args[args.length - 1], contents)
      onLine('out_time_us=N/A')
      onLine('out_time_us=25000000')
      onLine('progress=continue')
      onLine('out_time_us=100000000')
      return { code, stdout: '', stderr }
    })
  }
  const listing = async (dir: string) => (await fs.readdir(dir)).sort()

  it('writes the copy through a hidden file, then removes the source', async () => {
    await makeFiles(tmp.path, { 'staging/Top Gun_t02.mkv': 'twelve tracks' })
    const src = path.join(tmp.path, 'staging/Top Gun_t02.mkv')
    const dest = path.join(config.moviesDir, 'Top Gun (1986)/extras/Commentary.mkv')
    ffmpegWrites('commentary only')
    const progress: number[] = []
    await moveKeepingAudio(src, dest, [11], (f) => progress.push(f))
    expect(progress).toEqual([0.25, 1])
    expect(await fs.readFile(dest, 'utf8')).toBe('commentary only')
    expect(await listing(path.dirname(dest))).toEqual(['Commentary.mkv'])
    expect(await listing(path.join(tmp.path, 'staging'))).toEqual([])
    const [cmd, args] = proc.runStreaming.mock.calls[0]
    expect(cmd).toBe('ffmpeg')
    expect(args).toContain('0:a:11')
    expect(args[args.indexOf('-i') + 1]).toBe(src)
    expect(path.basename(args[args.length - 1])).toMatch(/^\.rip-review-\d+-Commentary\.mkv$/)
  })
  it('rewrites a library file in place when source and destination are the same', async () => {
    await makeFiles(config.moviesDir, { 'Top Gun (1986)/Top Gun (1986).mkv': 'twelve tracks' })
    const file = path.join(config.moviesDir, 'Top Gun (1986)/Top Gun (1986).mkv')
    ffmpegWrites('two tracks')
    await moveKeepingAudio(file, file, [0, 1], () => {})
    expect(await fs.readFile(file, 'utf8')).toBe('two tracks')
    expect(await listing(path.dirname(file))).toEqual(['Top Gun (1986).mkv'])
  })
  it('leaves nothing behind and keeps the source when ffmpeg fails', async () => {
    await makeFiles(tmp.path, { 'staging/a.mkv': 'original' })
    const src = path.join(tmp.path, 'staging/a.mkv')
    const dest = path.join(config.moviesDir, 'A (2000)/A (2000).mkv')
    ffmpegWrites('half a file', { code: 1, stderr: 'Error writing trailer: No space left on device\n' })
    await expect(moveKeepingAudio(src, dest, [0], () => {})).rejects.toThrow('ffmpeg failed (1): Error writing trailer: No space left on device')
    expect(await listing(path.dirname(dest))).toEqual([])
    expect(await fs.readFile(src, 'utf8')).toBe('original')
  })
  it('never overwrites a file that appeared at the destination meanwhile', async () => {
    await makeFiles(tmp.path, { 'staging/a.mkv': 'original' })
    await makeFiles(config.moviesDir, { 'A (2000)/A (2000).mkv': 'already there' })
    const src = path.join(tmp.path, 'staging/a.mkv')
    const dest = path.join(config.moviesDir, 'A (2000)/A (2000).mkv')
    ffmpegWrites('copy')
    await expect(moveKeepingAudio(src, dest, [0], () => {})).rejects.toThrow('already exists')
    expect(await fs.readFile(dest, 'utf8')).toBe('already there')
    expect(await listing(path.dirname(dest))).toEqual(['A (2000).mkv'])
    expect(await fs.readFile(src, 'utf8')).toBe('original')
  })
  it('explains a share that went stale during the copy', async () => {
    await makeFiles(tmp.path, { 'staging/a.mkv': 'original' })
    const dest = path.join(config.moviesDir, 'A (2000)/A (2000).mkv')
    ffmpegWrites('', { code: 1, stderr: `${dest}: Stale file handle\n` })
    await expect(moveKeepingAudio(path.join(tmp.path, 'staging/a.mkv'), dest, [0], () => {})).rejects.toThrow(`The NAS share ${config.moviesDir} has gone stale`)
  })
})

describe('reorganizeInPlace', () => {
  const plan = (folder: string, moves: [string, string][], reject: string[] = []): VideoPlan => ({ folder, moves: moves.map(([rel, dest]) => ({ rel, dest })), reject, errors: [], warnings: [], renames: [] })
  const tree = async (dir: string): Promise<string[]> => {
    const out: string[] = []
    for (const e of await fs.readdir(dir, { withFileTypes: true })) {
      if (e.isDirectory()) out.push(...(await tree(path.join(dir, e.name))).map((f) => `${e.name}/${f}`))
      else out.push(e.name)
    }
    return out.sort()
  }

  it('renames the folder and sorts its files, keeping artwork', async () => {
    await makeFiles(config.moviesDir, { 'Blues/Blues_t00.mkv': 'main', 'Blues/Blues_t01.mkv': 'trailer', 'Blues/poster.jpg': '' })
    const src = path.join(config.moviesDir, 'Blues')
    const p = plan('The Blues Brothers (1980)', [
      ['Blues_t00.mkv', 'The Blues Brothers (1980)/The Blues Brothers (1980).mkv'],
      ['Blues_t01.mkv', 'The Blues Brothers (1980)/trailers/Trailer.mkv'],
    ])
    expect(await inPlaceConflicts({ src, root: config.moviesDir, plan: p })).toEqual([])
    const r = await reorganizeInPlace({ src, root: config.moviesDir, plan: p })
    expect(r.folder).toBe(path.join(config.moviesDir, 'The Blues Brothers (1980)'))
    expect(await tree(config.moviesDir)).toEqual([
      'The Blues Brothers (1980)/The Blues Brothers (1980).mkv',
      'The Blues Brothers (1980)/poster.jpg',
      'The Blues Brothers (1980)/trailers/Trailer.mkv',
    ])
    expect(await fs.readFile(path.join(r.folder, 'The Blues Brothers (1980).mkv'), 'utf8')).toBe('main')
  })

  it('works inside the same folder, swapping names through temporary ones', async () => {
    await makeFiles(config.moviesDir, { 'Heat (1995)/Heat (1995).mkv': 'was extra', 'Heat (1995)/extras/real.mkv': 'main' })
    const src = path.join(config.moviesDir, 'Heat (1995)')
    const p = plan('Heat (1995)', [
      ['extras/real.mkv', 'Heat (1995)/Heat (1995).mkv'],
      ['Heat (1995).mkv', 'Heat (1995)/extras/real.mkv'],
    ])
    expect(await inPlaceConflicts({ src, root: config.moviesDir, plan: p })).toEqual([])
    await reorganizeInPlace({ src, root: config.moviesDir, plan: p })
    expect(await fs.readFile(path.join(src, 'Heat (1995).mkv'), 'utf8')).toBe('main')
    expect(await fs.readFile(path.join(src, 'extras/real.mkv'), 'utf8')).toBe('was extra')
    expect(await tree(src)).toEqual(['Heat (1995).mkv', 'extras/real.mkv'])
  })

  it('moves into an existing folder without overwriting, then removes the empty old one', async () => {
    await makeFiles(config.moviesDir, ['Heat (1995)/Heat (1995).mkv', 'HEAT/title_t00.mkv', 'HEAT/title_t01.mkv'])
    const src = path.join(config.moviesDir, 'HEAT')
    const clash = plan('Heat (1995)', [['title_t00.mkv', 'Heat (1995)/Heat (1995).mkv']])
    expect(await inPlaceConflicts({ src, root: config.moviesDir, plan: clash })).toEqual(['Heat (1995)/Heat (1995).mkv'])
    await expect(reorganizeInPlace({ src, root: config.moviesDir, plan: clash })).rejects.toThrow('Already on the NAS: Heat (1995)/Heat (1995).mkv')
    expect(await tree(src)).toEqual(['title_t00.mkv', 'title_t01.mkv'])

    const ok = plan('Heat (1995)', [
      ['title_t00.mkv', 'Heat (1995)/Heat (1995) - 4K.mkv'],
      ['title_t01.mkv', 'Heat (1995)/extras/4K - title_t01.mkv'],
    ])
    await reorganizeInPlace({ src, root: config.moviesDir, plan: ok })
    expect(await tree(config.moviesDir)).toEqual(['Heat (1995)/Heat (1995) - 4K.mkv', 'Heat (1995)/Heat (1995).mkv', 'Heat (1995)/extras/4K - title_t01.mkv'])
  })

  it('names the share when it has gone stale', async () => {
    await makeFiles(config.moviesDir, ['A/a.mkv'])
    const rename = vi.spyOn(fs, 'rename').mockRejectedValueOnce(Object.assign(new Error('Unknown system error -116'), { errno: -116 }))
    try {
      await expect(reorganizeInPlace({ src: path.join(config.moviesDir, 'A'), root: config.moviesDir, plan: plan('A (2000)', [['a.mkv', 'A (2000)/A (2000).mkv']]) })).rejects.toThrow(
        `The NAS share ${config.moviesDir} has gone stale`,
      )
    } finally {
      rename.mockRestore()
    }
  })

  it('refuses destinations outside the library', async () => {
    await makeFiles(config.moviesDir, ['A/a.mkv'])
    const p = plan('../escape', [['a.mkv', '../escape/a.mkv']])
    await expect(reorganizeInPlace({ src: path.join(config.moviesDir, 'A'), root: config.moviesDir, plan: p })).rejects.toThrow(/outside/)
    expect(await tree(config.moviesDir)).toEqual(['A/a.mkv'])
  })
})
