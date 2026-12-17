import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { config } from './config'
import type { AudioTrack } from '../lib/discdb'
import { exists, run } from './util'

export type Probe = { duration: number | null; tags: Record<string, string>; audio: AudioTrack[] }

const cache = new Map<string, Probe>()

/** ffprobe: length in seconds, lower-cased container tags and the audio tracks. Cached by path+size+mtime. */
export async function probe(file: string): Promise<Probe> {
  let key = file
  try {
    const st = await fs.stat(file)
    key = `${file}:${st.size}:${st.mtimeMs}`
  } catch {
    return { duration: null, tags: {}, audio: [] }
  }
  const hit = cache.get(key)
  if (hit) return hit
  const r = await run(
    'ffprobe',
    ['-v', 'error', '-show_entries', 'format=duration:format_tags:stream=codec_type,codec_name,profile,channels:stream_tags=language,title', '-of', 'json', file],
    { timeoutMs: 60_000 },
  )
  let result: Probe = { duration: null, tags: {}, audio: [] }
  try {
    const j = JSON.parse(r.stdout)
    const tags: Record<string, string> = {}
    for (const [k, v] of Object.entries(j.format?.tags ?? {})) tags[k.toLowerCase()] = String(v)
    const d = Number(j.format?.duration)
    const streams: any[] = j.streams ?? []
    result = { duration: Number.isFinite(d) ? d : null, tags, audio: streams.filter((s) => s.codec_type === 'audio').map(audioTrack) }
  } catch {}
  cache.set(key, result)
  return result
}

function audioTrack(s: { codec_name?: string; profile?: string; channels?: number; tags?: Record<string, string> }): AudioTrack {
  const tags = Object.fromEntries(Object.entries(s.tags ?? {}).map(([k, v]) => [k.toLowerCase(), String(v)]))
  const codec = s.codec_name === 'dts' && s.profile ? s.profile : (s.codec_name ?? '') // DTS-HD MA is a profile of dts
  return { language: tags.language && tags.language !== 'und' ? tags.language : null, codec, channels: s.channels ?? null, title: tags.title || null }
}

/** A JPEG frame from `fraction` (0-1) of the way through a video, `width` px wide. Cached on disk. */
export async function thumbnail(file: string, fraction: number, width = 320): Promise<string | null> {
  const st = await fs.stat(file)
  // The default width keeps its original cache key so existing thumbnails stay valid.
  const key = `${file}:${st.size}:${st.mtimeMs}:${fraction}` + (width === 320 ? '' : `:${width}`)
  const hash = createHash('sha1').update(key).digest('hex')
  const dir = path.join(config.stateDir, 'thumbs')
  const out = path.join(dir, `${hash}.jpg`)
  if (await exists(out)) return out
  await fs.mkdir(dir, { recursive: true })
  const { duration } = await probe(file)
  const at = Math.max(0, (duration ?? 60) * fraction)
  const r = await run(
    'ffmpeg',
    ['-v', 'error', '-ss', at.toFixed(1), '-i', file, '-frames:v', '1', '-vf', `scale=${width}:-2`, '-q:v', width > 320 ? '3' : '5', '-y', out],
    { timeoutMs: 60_000 },
  )
  return r.code === 0 && (await exists(out)) ? out : null
}
