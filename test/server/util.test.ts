import { promises as fs } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { assertInside, dirSize, exists, fromId, naturalCompare, removeEmptyDirs, run, runStreaming, toId, walkFiles } from '../../src/server/util'
import { makeFiles, useTempDir } from '../helpers'

const node = process.execPath
const tmp = useTempDir()

describe('ids', () => {
  it('round-trips a path through a URL-safe id', () => {
    const id = toId('movies/Heat (1995)')
    expect(id).toMatch(/^[\w-]+$/)
    expect(fromId('/srv/completed', id)).toBe(path.resolve('/srv/completed/movies/Heat (1995)'))
  })
  it('allows the root itself', () => {
    expect(fromId('/srv/completed', toId(''))).toBe(path.resolve('/srv/completed'))
  })
  it('refuses ids that point outside the root', () => {
    for (const rel of ['../etc/passwd', 'movies/../../etc', '/etc/passwd', '../completed-other/x']) {
      expect(() => fromId('/srv/completed', toId(rel)), rel).toThrow('Invalid path')
    }
  })
})

describe('assertInside', () => {
  it('accepts paths below the root', () => {
    expect(() => assertInside('/mnt/nas/movies', '/mnt/nas/movies/Heat (1995)/Heat (1995).mkv')).not.toThrow()
  })
  it('refuses the root itself, siblings sharing a prefix, and ../ escapes', () => {
    expect(() => assertInside('/mnt/nas/movies', '/mnt/nas/movies')).toThrow(/outside/)
    expect(() => assertInside('/mnt/nas/movies', '/mnt/nas/movies-old/x')).toThrow(/outside/)
    expect(() => assertInside('/mnt/nas/movies', '/mnt/nas/movies/../tv/x')).toThrow(/outside/)
  })
})

describe('naturalCompare', () => {
  it('sorts numbers by value', () => {
    expect(['title_t10.mkv', 'title_t2.mkv', 'title_t1.mkv'].sort(naturalCompare)).toEqual(['title_t1.mkv', 'title_t2.mkv', 'title_t10.mkv'])
    expect(['Season 10', 'Season 2', 'Season 1'].sort(naturalCompare)).toEqual(['Season 1', 'Season 2', 'Season 10'])
  })
  it('ignores case', () => {
    expect(naturalCompare('ABC', 'abc')).toBe(0)
    expect(['b', 'A', 'c'].sort(naturalCompare)).toEqual(['A', 'b', 'c'])
  })
})

describe('file helpers', () => {
  it('lists every file below a folder', async () => {
    await makeFiles(tmp.path, ['a.mkv', 'extras/b.mkv', 'extras/deep/c.txt'])
    const files = (await walkFiles(tmp.path)).map((f) => path.relative(tmp.path, f)).sort()
    expect(files).toEqual(['a.mkv', path.join('extras', 'b.mkv'), path.join('extras', 'deep', 'c.txt')])
  })
  it('treats a missing folder as empty', async () => {
    expect(await walkFiles(path.join(tmp.path, 'missing'))).toEqual([])
    expect(await dirSize(path.join(tmp.path, 'missing'))).toBe(0)
  })
  it('adds up file sizes', async () => {
    await makeFiles(tmp.path, { 'a.mkv': 'abc', 'extras/b.mkv': '12345' })
    expect(await dirSize(tmp.path)).toBe(8)
  })
  it('removes empty folders but keeps the root and anything with files', async () => {
    await makeFiles(tmp.path, ['keep/file.txt'])
    await fs.mkdir(path.join(tmp.path, 'empty/nested'), { recursive: true })
    await removeEmptyDirs(tmp.path)
    expect((await fs.readdir(tmp.path)).sort()).toEqual(['keep'])
  })
  it('removes an empty root when asked', async () => {
    const root = path.join(tmp.path, 'album')
    await fs.mkdir(path.join(root, 'Disc 1'), { recursive: true })
    await removeEmptyDirs(root, false)
    expect(await exists(root)).toBe(false)
  })
  it('checks whether a path exists', async () => {
    await makeFiles(tmp.path, ['a.mkv'])
    expect(await exists(path.join(tmp.path, 'a.mkv'))).toBe(true)
    expect(await exists(path.join(tmp.path, 'b.mkv'))).toBe(false)
  })
})

describe('run', () => {
  it('collects output and the exit code', async () => {
    const r = await run(node, ['-e', 'process.stdout.write("out"); process.stderr.write("err"); process.exit(3)'])
    expect(r).toEqual({ code: 3, stdout: 'out', stderr: 'err' })
  })
  it('passes extra environment variables', async () => {
    const r = await run(node, ['-e', 'process.stdout.write(process.env.RIP_REVIEW_TEST ?? "")'], { env: { RIP_REVIEW_TEST: 'yes' } })
    expect(r).toEqual({ code: 0, stdout: 'yes', stderr: '' })
  })
  it('does not throw when the program is missing', async () => {
    const r = await run('rip-review-no-such-program', [])
    expect(r.code).not.toBe(0)
    expect(r.stderr).toMatch(/ENOENT/)
  })
  it('stops a program that runs too long', async () => {
    const r = await run(node, ['-e', 'setTimeout(() => {}, 10_000)'], { timeoutMs: 200 })
    expect(r.code).not.toBe(0)
  })
})

describe('runStreaming', () => {
  it('reports each line as it arrives, splitting on \\r and \\n', async () => {
    const lines: string[] = []
    const r = await runStreaming(node, ['-e', 'process.stdout.write("  10%\\r  50%\\r\\n\\ndone\\n")'], (l) => lines.push(l))
    expect(lines).toEqual(['  10%', '  50%', 'done'])
    expect(r.code).toBe(0)
  })
  it('collects stderr and the exit code', async () => {
    const r = await runStreaming(node, ['-e', 'process.stderr.write("bad"); process.exit(23)'], () => {})
    expect(r).toMatchObject({ code: 23, stderr: 'bad' })
  })
  it('returns 127 when the program is missing', async () => {
    const r = await runStreaming('rip-review-no-such-program', [], () => {})
    expect(r.code).toBe(127)
    expect(r.stderr).toMatch(/ENOENT/)
  })
})
