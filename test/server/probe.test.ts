import { promises as fs } from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makeFiles, useTempDir } from '../helpers'

const config = vi.hoisted(() => ({ stateDir: '' }))
vi.mock('../../src/server/config', () => ({ config }))
// ffprobe and ffmpeg are replaced; file checks stay real
const proc = vi.hoisted(() => ({ run: vi.fn() }))
vi.mock('../../src/server/util', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../src/server/util')>()), ...proc }))

import { probe, thumbnail } from '../../src/server/probe'

const tmp = useTempDir()
const ffprobeSays = (format: unknown) => ({ code: 0, stdout: JSON.stringify({ format }), stderr: '' })
const callsTo = (cmd: string) => proc.run.mock.calls.filter((c) => c[0] === cmd)

beforeEach(() => {
  config.stateDir = path.join(tmp.path, 'state')
  proc.run.mockReset()
})

describe('probe', () => {
  it('returns nothing for a missing file, without running ffprobe', async () => {
    expect(await probe(path.join(tmp.path, 'missing.flac'))).toEqual({ duration: null, tags: {}, audio: [] })
    expect(proc.run).not.toHaveBeenCalled()
  })

  it('reads the length and lower-cases tag names', async () => {
    const file = path.join(tmp.path, 'money.flac')
    await makeFiles(tmp.path, ['money.flac'])
    proc.run.mockResolvedValue(ffprobeSays({ duration: '382.4', tags: { TITLE: 'Money', Track: '6', ALBUM_ARTIST: 'Pink Floyd' } }))
    expect(await probe(file)).toEqual({ duration: 382.4, tags: { title: 'Money', track: '6', album_artist: 'Pink Floyd' }, audio: [] })
    expect(proc.run).toHaveBeenCalledWith(
      'ffprobe',
      ['-v', 'error', '-show_entries', 'format=duration:format_tags:stream=codec_type,codec_name,profile,channels:stream_tags=language,title', '-of', 'json', file],
      { timeoutMs: 60_000 },
    )
  })

  it('lists the audio tracks, with DTS-HD by its profile and no "und" language', async () => {
    const file = path.join(tmp.path, 'episode.mkv')
    await makeFiles(tmp.path, ['episode.mkv'])
    const streams = [
      { codec_type: 'video', codec_name: 'h264' },
      { codec_type: 'audio', codec_name: 'dts', profile: 'DTS-HD MA', channels: 2, tags: { language: 'eng' } },
      { codec_type: 'audio', codec_name: 'ac3', channels: 2, tags: { LANGUAGE: 'und', title: 'Commentary' } },
      { codec_type: 'subtitle', codec_name: 'hdmv_pgs_subtitle', tags: { language: 'eng' } },
    ]
    proc.run.mockResolvedValue({ code: 0, stdout: JSON.stringify({ format: { duration: '1431.9' }, streams }), stderr: '' })
    expect((await probe(file)).audio).toEqual([
      { language: 'eng', codec: 'DTS-HD MA', channels: 2, title: null },
      { language: null, codec: 'ac3', channels: 2, title: 'Commentary' },
    ])
  })

  it('copes with ffprobe failing or not knowing the length', async () => {
    await makeFiles(tmp.path, ['broken.mkv', 'stream.ts'])
    proc.run.mockResolvedValueOnce({ code: 1, stdout: '', stderr: 'Invalid data found' })
    expect(await probe(path.join(tmp.path, 'broken.mkv'))).toEqual({ duration: null, tags: {}, audio: [] })
    proc.run.mockResolvedValueOnce(ffprobeSays({ duration: 'N/A' }))
    expect(await probe(path.join(tmp.path, 'stream.ts'))).toEqual({ duration: null, tags: {}, audio: [] })
  })

  it('remembers results until the file changes', async () => {
    const file = path.join(tmp.path, 'title_t00.mkv')
    await makeFiles(tmp.path, { 'title_t00.mkv': 'a' })
    proc.run.mockResolvedValue(ffprobeSays({ duration: '1398' }))
    await probe(file)
    await probe(file)
    expect(proc.run).toHaveBeenCalledTimes(1)
    await fs.appendFile(file, 'more')
    await probe(file)
    expect(proc.run).toHaveBeenCalledTimes(2)
  })
})

describe('thumbnail', () => {
  /** ffprobe reports `duration`; ffmpeg writes the frame (or fails). */
  function tools(duration: string | undefined, ffmpegWorks = true) {
    proc.run.mockImplementation(async (cmd: string, args: string[]) => {
      if (cmd === 'ffprobe') return ffprobeSays({ duration })
      if (!ffmpegWorks) return { code: 1, stdout: '', stderr: 'error' }
      await fs.writeFile(args[args.length - 1], 'jpeg')
      return { code: 0, stdout: '', stderr: '' }
    })
  }

  it('grabs a frame part-way through and caches it on disk', async () => {
    const file = path.join(tmp.path, 'title_t00.mkv')
    await makeFiles(tmp.path, ['title_t00.mkv'])
    tools('1000')
    const out = await thumbnail(file, 0.25)
    expect(out).toMatch(new RegExp(`^${path.join(config.stateDir, 'thumbs').replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')}/[0-9a-f]{40}\\.jpg$`))
    const args = callsTo('ffmpeg')[0][1] as string[]
    expect(args.slice(0, 6)).toEqual(['-v', 'error', '-ss', '250.0', '-i', file])
    expect(await thumbnail(file, 0.25)).toBe(out)
    expect(callsTo('ffmpeg')).toHaveLength(1)
    expect(await thumbnail(file, 0.5)).not.toBe(out)
  })

  it('makes a separate, larger frame when asked for a width', async () => {
    const file = path.join(tmp.path, 'title_t01.mkv')
    await makeFiles(tmp.path, ['title_t01.mkv'])
    tools('1000')
    const small = await thumbnail(file, 0.5)
    const large = await thumbnail(file, 0.5, 1280)
    expect(large).not.toBe(small)
    expect(callsTo('ffmpeg')[0][1]).toContain('scale=320:-2')
    expect(callsTo('ffmpeg')[1][1]).toContain('scale=1280:-2')
  })

  it('assumes a minute when the length is unknown', async () => {
    const file = path.join(tmp.path, 'unknown.mkv')
    await makeFiles(tmp.path, ['unknown.mkv'])
    tools(undefined)
    await thumbnail(file, 0.5)
    expect(callsTo('ffmpeg')[0][1]).toContain('30.0')
  })

  it('returns null when ffmpeg fails', async () => {
    const file = path.join(tmp.path, 'bad.mkv')
    await makeFiles(tmp.path, ['bad.mkv'])
    tools('100', false)
    expect(await thumbnail(file, 0.5)).toBeNull()
  })
})
