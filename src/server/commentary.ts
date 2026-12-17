// Which audio tracks of a ripped title are commentaries, by listening (src/lib/commentary.ts does the scoring).
// The review page asks for each title it would save, and offers to save each commentary as its own bonus
// feature (docs/commentary-detection.md has the results this is built on).
//
// ffmpeg decodes a few short samples spread over the title, every audio track at once, as mono float32 at
// 8 kHz. Each track is then compared with the main track of its language (the first track in that language),
// or with the title's first track when its language has none (a dub). The tracks that comparison isn't sure
// of, and long titles with a single track (a commentary-only copy of a film), are played to an audio model
// on an Ollama server when OLLAMA_URL is set (ollama.ts).
import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { compareTracks, RATE, verdict, type Comparison, type Verdict } from '~/lib/commentary'
import { config } from './config'
import { askModel, MODEL_CLIP_SECONDS, MODEL_CLIPS, modelConfigured, type ModelOpinion } from './ollama'
import { run, runBuffer } from './util'

export const SAMPLE_POINTS = 6
export const SAMPLE_SECONDS = 15 // as good as 30 s on the test disc, and half the reading

/** Start times of the samples: evenly spread, skipping the first and last 8% (logos, recaps, credits). */
export function samplePoints(duration: number, points = SAMPLE_POINTS, seconds = SAMPLE_SECONDS): number[] {
  if (duration <= seconds) return [0]
  const usable = duration * 0.84
  const n = Math.max(1, Math.min(points, Math.floor(usable / seconds)))
  return Array.from({ length: n }, (_, k) => Math.max(0, Math.min(duration - seconds, duration * 0.08 + (usable * (k + 0.5)) / n - seconds / 2)))
}

/** ffmpeg arguments: `seconds` of audio tracks `tracks` from `start`, as interleaved mono float32 at RATE. */
export function sampleArgs(file: string, tracks: number[], start: number, seconds = SAMPLE_SECONDS): string[] {
  const chains = tracks.map((t, i) => `[0:a:${t}]aresample=${RATE},aformat=sample_fmts=flt:channel_layouts=mono[a${i}]`)
  const merge = tracks.length > 1 ? `;${tracks.map((_, i) => `[a${i}]`).join('')}amerge=inputs=${tracks.length}[out]` : ''
  return [
    '-v', 'error', '-nostdin',
    '-ss', start.toFixed(1), '-t', String(seconds),
    '-i', file,
    '-filter_complex', chains.join(';') + merge,
    '-map', tracks.length > 1 ? '[out]' : '[a0]',
    '-f', 'f32le', 'pipe:1',
  ]
}

/** Samples of each track: result[i][k] is track tracks[i] at sample point k. */
export async function sampleTracks(file: string, tracks: number[], duration: number): Promise<Float32Array[][]> {
  const out: Float32Array[][] = tracks.map(() => [])
  for (const start of samplePoints(duration)) {
    const r = await runBuffer('ffmpeg', sampleArgs(file, tracks, start))
    if (r.code !== 0) throw new Error(`ffmpeg couldn't decode the audio: ${r.stderr.trim().split('\n').pop() ?? ''}`)
    const all = new Float32Array(r.stdout.buffer, r.stdout.byteOffset, Math.floor(r.stdout.byteLength / 4))
    const frames = Math.floor(all.length / tracks.length)
    for (let i = 0; i < tracks.length; i++) {
      const x = new Float32Array(frames)
      for (let j = 0; j < frames; j++) x[j] = all[j * tracks.length + i]
      out[i].push(x)
    }
  }
  return out
}

export type TrackCheck = { track: number; language: string; against: number | null; verdict: Verdict | 'main'; comparison?: Comparison }

/**
 * The track each track is compared with (null for the title's first track, the main one): the first track in
 * its language, or the first track when it is the first in its language (a dub, or an untagged track).
 */
export function mainTracks(languages: string[]): (number | null)[] {
  return languages.map((lang, i) => {
    if (i === 0) return null
    const first = lang && lang !== 'und' ? languages.indexOf(lang) : -1
    return first >= 0 && first < i ? first : 0
  })
}

/** The language of each audio track (lower case, 'und' when untagged) and the title's length. */
async function readTracks(file: string): Promise<{ languages: string[]; duration: number }> {
  const r = await run('ffprobe', ['-v', 'error', '-select_streams', 'a', '-show_entries', 'format=duration:stream_tags=language', '-of', 'json', file], { timeoutMs: 60_000 })
  let j: any = {}
  try {
    j = JSON.parse(r.stdout)
  } catch {}
  const languages: string[] = (j.streams ?? []).map((s: any) => String(s.tags?.language ?? s.tags?.LANGUAGE ?? 'und').toLowerCase())
  return { languages, duration: Number(j.format?.duration) }
}

/** Listen to every audio track of `file` and say which are commentaries. */
export async function checkCommentary(file: string): Promise<TrackCheck[]> {
  return compareAll(file, await readTracks(file))
}

async function compareAll(file: string, { languages, duration }: { languages: string[]; duration: number }): Promise<TrackCheck[]> {
  if (!languages.length || !Number.isFinite(duration)) return []
  const against = mainTracks(languages)
  if (languages.length === 1) return [{ track: 0, language: languages[0], against: null, verdict: 'main' }]
  const samples = await sampleTracks(file, languages.map((_, i) => i), duration)
  return languages.map((language, track) => {
    const main = against[track]
    if (main === null) return { track, language, against: null, verdict: 'main' }
    const comparison = compareTracks(samples[main], samples[track])
    return { track, language, against: main, verdict: verdict(comparison), comparison }
  })
}

// ---- What the review page asks for ----

/** A title with a single track is played to the model only if it's at least this long (featurettes aren't). */
export const SINGLE_TRACK_MIN_SECONDS = 10 * 60

export type TrackResult = Omit<TrackCheck, 'comparison'> & {
  gainDb?: number // the track's level against the one it was compared with
  model?: ModelOpinion // the audio model's answer, when it was asked
  commentary: boolean // the conclusion
}
export type AudioCheck = {
  tracks: TrackResult[]
  modelError?: string // the model was needed but couldn't answer
}

/** Which tracks need the model, given the comparison: the unsure ones, or a long title's only track. */
export function needsModel(checks: TrackCheck[], duration: number): number[] {
  if (checks.length === 1) return duration >= SINGLE_TRACK_MIN_SECONDS ? [0] : []
  return checks.filter((c) => c.verdict === 'unsure').map((c) => c.track)
}

/** The comparison's verdicts, settled by the model's answers where it was asked. */
export function conclude(checks: TrackCheck[], opinions: Map<number, ModelOpinion>): TrackResult[] {
  return checks.map(({ comparison, ...c }) => {
    const model = opinions.get(c.track)
    return {
      ...c,
      ...(comparison && { gainDb: Math.round(comparison.gainDb * 10) / 10 }),
      ...(model && { model }),
      commentary: c.verdict === 'commentary' || Boolean(model?.commentary),
    }
  })
}

async function runCheck(file: string): Promise<AudioCheck> {
  const info = await readTracks(file)
  const checks = await compareAll(file, info)
  const opinions = new Map<number, ModelOpinion>()
  let modelError: string | undefined
  if (modelConfigured()) {
    const starts = samplePoints(info.duration, MODEL_CLIPS, MODEL_CLIP_SECONDS)
    for (const track of needsModel(checks, info.duration)) {
      try {
        opinions.set(track, await askModel(file, track, starts))
      } catch (e) {
        modelError = `Couldn't ask ${config.ollamaAudioModel} for a second opinion: ${(e as Error).message}`
        break
      }
    }
  }
  return { tracks: conclude(checks, opinions), ...(modelError && { modelError }) }
}

// Results are kept by path+size+mtime, in memory and on disk (a title isn't listened to twice), except one
// where the model couldn't answer: that's tried again after a few minutes.
const RETRY_MS = 5 * 60_000
const memory = new Map<string, { result: AudioCheck; at: number }>()
const running = new Map<string, Promise<AudioCheck>>()
let queue: Promise<unknown> = Promise.resolve()

/** Which audio tracks of `file` are commentaries. One title is listened to at a time. */
export async function audioCheck(file: string): Promise<AudioCheck> {
  const st = await fs.stat(file)
  const key = `${file}:${st.size}:${st.mtimeMs}:${modelConfigured() ? config.ollamaAudioModel : ''}`
  const hit = memory.get(key)
  if (hit && (!hit.result.modelError || Date.now() - hit.at < RETRY_MS)) return hit.result
  const cacheFile = path.join(config.stateDir, 'commentary', `${createHash('sha1').update(key).digest('hex')}.json`)
  if (!hit) {
    const saved = await fs.readFile(cacheFile, 'utf8').then((t) => JSON.parse(t) as AudioCheck, () => null)
    if (saved) {
      memory.set(key, { result: saved, at: Date.now() })
      return saved
    }
  }
  const pending = running.get(key)
  if (pending) return pending
  const job = queue.then(() => runCheck(file))
  queue = job.catch(() => {})
  running.set(key, job)
  try {
    const result = await job
    memory.set(key, { result, at: Date.now() })
    if (!result.modelError) {
      // Not being able to keep it only means listening again next time
      await fs.mkdir(path.dirname(cacheFile), { recursive: true }).then(() => fs.writeFile(cacheFile, JSON.stringify(result))).catch(() => {})
    }
    return result
  } finally {
    running.delete(key)
  }
}
