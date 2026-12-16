// Prototype: which audio tracks of a ripped title are commentaries, by listening (src/lib/commentary.ts does
// the scoring). Not wired into saving yet.
//
// ffmpeg decodes a few short samples spread over the title, every audio track at once, as mono float32 at
// 8 kHz. Each track is then compared with the main track of its language (the first track in that language),
// or with the title's first track when its language has none (a dub).
import { compareTracks, RATE, verdict, type Comparison, type Verdict } from '~/lib/commentary'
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

/** Listen to every audio track of `file` and say which are commentaries. */
export async function checkCommentary(file: string): Promise<TrackCheck[]> {
  const r = await run('ffprobe', ['-v', 'error', '-select_streams', 'a', '-show_entries', 'format=duration:stream_tags=language', '-of', 'json', file], { timeoutMs: 60_000 })
  let j: any = {}
  try {
    j = JSON.parse(r.stdout)
  } catch {}
  const languages: string[] = (j.streams ?? []).map((s: any) => String(s.tags?.language ?? s.tags?.LANGUAGE ?? 'und').toLowerCase())
  const duration = Number(j.format?.duration)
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
