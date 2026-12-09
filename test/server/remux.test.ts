import { beforeEach, describe, expect, it, vi } from 'vitest'

// ffmpeg is replaced
const proc = vi.hoisted(() => ({ runStreaming: vi.fn() }))
vi.mock('../../src/server/util', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../src/server/util')>()), ...proc }))

import { keepAudio, keepAudioArgs, parseProgressSeconds } from '../../src/server/remux'

beforeEach(() => {
  proc.runStreaming.mockReset() // in braces: a function returned from beforeEach is run as a cleanup hook
})

describe('keepAudioArgs', () => {
  const after = (args: string[], flag: string) => args.flatMap((a, i) => (a === flag ? [args[i + 1]] : []))

  it('copies the video, the chosen audio tracks, subtitles and attachments without re-encoding', () => {
    const args = keepAudioArgs('/rips/Top Gun_t02.mkv', '/nas/.tmp-Commentary.mkv', [11])
    expect(after(args, '-i')).toEqual(['/rips/Top Gun_t02.mkv'])
    expect(after(args, '-map')).toEqual(['0:v', '0:a:11', '0:s?', '0:t?'])
    expect(after(args, '-c')).toEqual(['copy'])
    expect(args).toContain('-n') // never overwrites
    expect(args.at(-1)).toBe('/nas/.tmp-Commentary.mkv')
  })
  it('makes the first kept track the default and clears the flag on the rest', () => {
    const args = keepAudioArgs('/a.mkv', '/b.mkv', [0, 1, 11])
    expect(after(args, '-map')).toEqual(['0:v', '0:a:0', '0:a:1', '0:a:11', '0:s?', '0:t?'])
    expect(after(args, '-disposition:a:0')).toEqual(['default'])
    expect(after(args, '-disposition:a:1')).toEqual(['0'])
    expect(after(args, '-disposition:a:2')).toEqual(['0'])
  })
  it('reports progress on stdout', () => {
    expect(after(keepAudioArgs('/a.mkv', '/b.mkv', [0]), '-progress')).toEqual(['pipe:1'])
  })
})

describe('parseProgressSeconds', () => {
  it('reads how far ffmpeg has written', () => {
    expect(parseProgressSeconds('out_time_us=6550200000')).toBe(6550.2)
    expect(parseProgressSeconds('out_time_ms=1500000')).toBe(1.5) // older name, also microseconds
    expect(parseProgressSeconds('out_time_us=N/A')).toBeNull()
    expect(parseProgressSeconds('out_time=00:00:01.500000')).toBeNull()
    expect(parseProgressSeconds('progress=continue')).toBeNull()
  })
})

describe('keepAudio', () => {
  it('reports the fraction done, capped at 1', async () => {
    proc.runStreaming.mockImplementation(async (_c: string, _a: string[], onLine: (l: string) => void) => {
      for (const l of ['out_time_us=N/A', 'out_time_us=50000000', 'out_time_us=201000000']) onLine(l)
      return { code: 0, stdout: '', stderr: '' }
    })
    const seen: number[] = []
    await keepAudio('/a.mkv', '/b.mkv', [2], 200, (f) => seen.push(f))
    expect(seen).toEqual([0.25, 1])
    expect(proc.runStreaming.mock.calls[0].slice(0, 2)).toEqual(['ffmpeg', keepAudioArgs('/a.mkv', '/b.mkv', [2])])
  })
  it('reports nothing when the length is unknown', async () => {
    proc.runStreaming.mockImplementation(async (_c: string, _a: string[], onLine: (l: string) => void) => {
      onLine('out_time_us=50000000')
      return { code: 0, stdout: '', stderr: '' }
    })
    const seen: number[] = []
    await keepAudio('/a.mkv', '/b.mkv', [0], null, (f) => seen.push(f))
    expect(seen).toEqual([])
  })
  it('fails with the end of ffmpeg\'s error output', async () => {
    proc.runStreaming.mockResolvedValue({ code: 1, stdout: '', stderr: 'Stream map \'0:a:11\' matches no streams.\n' })
    await expect(keepAudio('/a.mkv', '/b.mkv', [11], 100, () => {})).rejects.toThrow("ffmpeg failed (1): Stream map '0:a:11' matches no streams.")
  })
})
