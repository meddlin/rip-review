import { beforeEach, describe, expect, it, vi } from 'vitest'
import { RATE } from '../../src/lib/commentary'
import { film, voice } from '../synthetic-audio'

// ffprobe and ffmpeg are replaced
const proc = vi.hoisted(() => ({ run: vi.fn(), runBuffer: vi.fn() }))
vi.mock('../../src/server/util', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../src/server/util')>()), ...proc }))

// and so is the audio model on the Ollama server
const model = vi.hoisted(() => ({ askModel: vi.fn() }))
vi.mock('../../src/server/ollama', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../src/server/ollama')>()), ...model }))

import { existsSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { config } from '../../src/server/config'
import { audioCheck, checkCommentary, conclude, mainTracks, needsModel, sampleArgs, samplePoints, sampleTracks, SINGLE_TRACK_MIN_SECONDS, type TrackCheck } from '../../src/server/commentary'

const ffprobeSays = (duration: string, languages: string[]) => ({
  code: 0,
  stdout: JSON.stringify({ format: { duration }, streams: languages.map((language) => ({ tags: { language } })) }),
  stderr: '',
})

/** What ffmpeg writes for these tracks: interleaved float32 samples. */
function interleaved(tracks: Float32Array[]): Buffer {
  const n = tracks[0].length
  const all = new Float32Array(n * tracks.length)
  for (let j = 0; j < n; j++) for (let i = 0; i < tracks.length; i++) all[j * tracks.length + i] = tracks[i][j]
  return Buffer.from(all.buffer)
}

beforeEach(() => {
  proc.run.mockReset()
  proc.runBuffer.mockReset()
  model.askModel.mockReset()
})

describe('samplePoints', () => {
  it('spreads six 15 s samples over a title, away from its start and end', () => {
    const points = samplePoints(1430)
    expect(points).toHaveLength(6)
    expect(points[0]).toBeGreaterThan(1430 * 0.08)
    expect(points[5] + 15).toBeLessThan(1430 * 0.92)
    expect(points[1] - points[0]).toBeCloseTo(1430 * 0.14, 0)
  })

  it('takes fewer from a short title, and one from a very short one', () => {
    expect(samplePoints(60)).toHaveLength(3)
    expect(samplePoints(10)).toEqual([0])
  })
})

describe('sampleArgs', () => {
  it('decodes every track at once, mono at 8 kHz, side by side', () => {
    const args = sampleArgs('/rips/t00.mkv', [0, 1, 2], 215)
    expect(args.slice(0, 9)).toEqual(['-v', 'error', '-nostdin', '-ss', '215.0', '-t', '15', '-i', '/rips/t00.mkv'])
    expect(args[args.indexOf('-filter_complex') + 1]).toBe(
      '[0:a:0]aresample=8000,aformat=sample_fmts=flt:channel_layouts=mono[a0];' +
        '[0:a:1]aresample=8000,aformat=sample_fmts=flt:channel_layouts=mono[a1];' +
        '[0:a:2]aresample=8000,aformat=sample_fmts=flt:channel_layouts=mono[a2];' +
        '[a0][a1][a2]amerge=inputs=3[out]',
    )
    expect(args.slice(-5)).toEqual(['-map', '[out]', '-f', 'f32le', 'pipe:1'])
  })

  it('needs no merge for one track', () => {
    const args = sampleArgs('/rips/t09.mkv', [0], 0)
    expect(args[args.indexOf('-filter_complex') + 1]).toBe('[0:a:0]aresample=8000,aformat=sample_fmts=flt:channel_layouts=mono[a0]')
    expect(args).toContain('[a0]')
  })
})

describe('sampleTracks', () => {
  it('splits ffmpeg’s output into each track’s samples', async () => {
    const a = Float32Array.from([1, 2, 3])
    const b = Float32Array.from([-1, -2, -3])
    proc.runBuffer.mockResolvedValue({ code: 0, stdout: interleaved([a, b]), stderr: '' })
    const out = await sampleTracks('/rips/t00.mkv', [0, 1], 1430)
    expect(proc.runBuffer).toHaveBeenCalledTimes(6)
    expect(out).toHaveLength(2)
    expect(out[0]).toHaveLength(6)
    expect([...out[0][0]]).toEqual([1, 2, 3])
    expect([...out[1][5]]).toEqual([-1, -2, -3])
  })

  it('says when ffmpeg fails', async () => {
    proc.runBuffer.mockResolvedValue({ code: 1, stdout: Buffer.alloc(0), stderr: 'Stream specifier :a:3 matches no streams' })
    await expect(sampleTracks('/rips/t00.mkv', [3], 1430)).rejects.toThrow(/matches no streams/)
  })
})

describe('mainTracks', () => {
  it('compares each track with the first one in its language, and dubs with the first track', () => {
    expect(mainTracks(['eng', 'eng', 'spa', 'fra', 'eng'])).toEqual([null, 0, 0, 0, 0])
    expect(mainTracks(['jpn', 'eng', 'jpn', 'eng'])).toEqual([null, 0, 0, 1])
    expect(mainTracks(['eng', 'und', 'und'])).toEqual([null, 0, 0])
  })
})

describe('checkCommentary', () => {
  it('finds the commentary among a Blu-ray’s tracks', async () => {
    proc.run.mockResolvedValue(ffprobeSays('600', ['eng', 'eng', 'spa', 'eng']))
    let point = 0
    proc.runBuffer.mockImplementation(async () => {
      const k = point++
      const n = 15 * RATE
      const bed = film(15, 10 + k)
      const lines = voice(15, 20 + k, { pitch: 120 })
      const spanish = voice(15, 30 + k, { pitch: 190 })
      const talk = voice(15, 40 + k, { pitch: 150, busy: 0.8 })
      const main = new Float32Array(n), core = new Float32Array(n), dub = new Float32Array(n), comm = new Float32Array(n)
      for (let i = 0; i < n; i++) {
        main[i] = bed[i] + lines[i]
        core[i] = main[i]
        dub[i] = bed[i] + spanish[i]
        comm[i] = 0.2 * main[i] + 0.6 * talk[i]
      }
      return { code: 0, stdout: interleaved([main, core, dub, comm]), stderr: '' }
    })
    const checks = await checkCommentary('/rips/t00.mkv')
    expect(checks.map((c) => [c.track, c.language, c.against, c.verdict])).toEqual([
      [0, 'eng', null, 'main'],
      [1, 'eng', 0, 'same'],
      [2, 'spa', 0, 'dub'],
      [3, 'eng', 0, 'commentary'],
    ])
    expect(proc.runBuffer).toHaveBeenCalledTimes(samplePoints(600).length) // all tracks in one pass per sample
  })

  it('has nothing to compare a single track with', async () => {
    proc.run.mockResolvedValue(ffprobeSays('1431', ['eng']))
    expect(await checkCommentary('/rips/t09.mkv')).toEqual([{ track: 0, language: 'eng', against: null, verdict: 'main' }])
    expect(proc.runBuffer).not.toHaveBeenCalled()
  })

  it('returns nothing when ffprobe can’t read the file', async () => {
    proc.run.mockResolvedValue({ code: 1, stdout: '', stderr: 'Invalid data' })
    expect(await checkCommentary('/rips/broken.mkv')).toEqual([])
  })
})

describe('needsModel', () => {
  const check = (track: number, verdict: TrackCheck['verdict']): TrackCheck => ({ track, language: 'eng', against: track ? 0 : null, verdict })

  it('asks about the tracks the comparison isn’t sure of', () => {
    expect(needsModel([check(0, 'main'), check(1, 'same'), check(2, 'unsure'), check(3, 'commentary'), check(4, 'unsure')], 1400)).toEqual([2, 4])
  })
  it('asks about a long title’s only track (a commentary-only copy), not a featurette’s', () => {
    expect(needsModel([check(0, 'main')], SINGLE_TRACK_MIN_SECONDS)).toEqual([0])
    expect(needsModel([check(0, 'main')], SINGLE_TRACK_MIN_SECONDS - 1)).toEqual([])
  })
})

describe('conclude', () => {
  it('takes the comparison’s commentaries, and the model’s answer where it was asked', () => {
    const comparison = { gainDb: -13.44, shared: 0.5, missing: 0.02, extra: 0.86, lagSec: 0, votes: 0.83, segments: [] }
    const results = conclude(
      [
        { track: 0, language: 'eng', against: null, verdict: 'main' },
        { track: 1, language: 'eng', against: 0, verdict: 'commentary', comparison },
        { track: 2, language: 'eng', against: 0, verdict: 'unsure', comparison: { ...comparison, gainDb: -5 } },
        { track: 3, language: 'fre', against: 0, verdict: 'unsure', comparison: { ...comparison, gainDb: -3 } },
      ],
      new Map([
        [2, { commentary: true, language: 'English', evidence: 'two people discussing the episode' }],
        [3, { commentary: false, language: 'French', evidence: 'the characters speaking French' }],
      ]),
    )
    expect(results.map((r) => [r.track, r.commentary])).toEqual([[0, false], [1, true], [2, true], [3, false]])
    expect(results[1]).toEqual({ track: 1, language: 'eng', against: 0, verdict: 'commentary', gainDb: -13.4, commentary: true })
    expect(results[2].model?.evidence).toBe('two people discussing the episode')
  })
})

describe('audioCheck', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'commentary-'))
  const title = (name: string) => {
    const file = path.join(dir, name)
    writeFileSync(file, name)
    return file
  }
  beforeEach(() => {
    config.stateDir = path.join(dir, 'state')
    config.ollamaUrl = ''
  })

  it('asks the model about a long single-track title, and keeps the answer', async () => {
    config.ollamaUrl = 'http://ollama.test:11434'
    proc.run.mockResolvedValue(ffprobeSays('1431', ['eng']))
    model.askModel.mockResolvedValue({ commentary: true, language: 'English', evidence: 'the creators talking' })
    const file = title('t09.mkv')
    const first = await audioCheck(file)
    expect(first.tracks).toEqual([{ track: 0, language: 'eng', against: null, verdict: 'main', model: { commentary: true, language: 'English', evidence: 'the creators talking' }, commentary: true }])
    expect(model.askModel).toHaveBeenCalledWith(file, 0, samplePoints(1431, 6, 30))
    expect(await audioCheck(file)).toEqual(first)
    expect(proc.run).toHaveBeenCalledTimes(1) // listened to once
    expect(readdirSync(path.join(dir, 'state/commentary'))).toHaveLength(1)
  })

  it('doesn’t ask without an Ollama server', async () => {
    proc.run.mockResolvedValue(ffprobeSays('1431', ['eng']))
    expect((await audioCheck(title('alone.mkv'))).tracks[0].commentary).toBe(false)
    expect(model.askModel).not.toHaveBeenCalled()
  })

  it('says when the model couldn’t answer, and doesn’t keep that on disk', async () => {
    config.ollamaUrl = 'http://ollama.test:11434'
    config.stateDir = path.join(dir, 'state-error')
    proc.run.mockResolvedValue(ffprobeSays('1431', ['eng']))
    model.askModel.mockRejectedValue(new Error('fetch failed'))
    const result = await audioCheck(title('offline.mkv'))
    expect(result.tracks[0].commentary).toBe(false)
    expect(result.modelError).toBe("Couldn't ask gemma4:e2b for a second opinion: fetch failed")
    expect(existsSync(path.join(dir, 'state-error/commentary'))).toBe(false)
  })

  it('listens to one title at a time, and once per title', async () => {
    proc.run.mockResolvedValue(ffprobeSays('600', ['eng']))
    const file = title('same.mkv')
    const [a, b] = await Promise.all([audioCheck(file), audioCheck(file)])
    expect(a).toEqual(b)
    expect(proc.run).toHaveBeenCalledTimes(1)
  })
})
