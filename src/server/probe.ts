import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { config } from './config'
import { exists, run } from './util'

export type Probe = { duration: number | null; tags: Record<string, string> }

const cache = new Map<string, Probe>()

/** ffprobe: length in seconds and lower-cased container tags. Cached by path+size+mtime. */
export async function probe(file: string): Promise<Probe> {
  let key = file
  try {
    const st = await fs.stat(file)
    key = `${file}:${st.size}:${st.mtimeMs}`
  } catch {
    return { duration: null, tags: {} }
  }
  const hit = cache.get(key)
  if (hit) return hit
  const r = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:format_tags', '-of', 'json', file], {
    timeoutMs: 60_000,
  })
  let result: Probe = { duration: null, tags: {} }
  try {
    const j = JSON.parse(r.stdout)
    const tags: Record<string, string> = {}
    for (const [k, v] of Object.entries(j.format?.tags ?? {})) tags[k.toLowerCase()] = String(v)
    const d = Number(j.format?.duration)
    result = { duration: Number.isFinite(d) ? d : null, tags }
  } catch {}
  cache.set(key, result)
  return result
}

/** A JPEG frame from `fraction` (0-1) of the way through a video. Cached on disk. */
export async function thumbnail(file: string, fraction: number): Promise<string | null> {
  const st = await fs.stat(file)
  const hash = createHash('sha1').update(`${file}:${st.size}:${st.mtimeMs}:${fraction}`).digest('hex')
  const dir = path.join(config.stateDir, 'thumbs')
  const out = path.join(dir, `${hash}.jpg`)
  if (await exists(out)) return out
  await fs.mkdir(dir, { recursive: true })
  const { duration } = await probe(file)
  const at = Math.max(0, (duration ?? 60) * fraction)
  const r = await run(
    'ffmpeg',
    ['-v', 'error', '-ss', at.toFixed(1), '-i', file, '-frames:v', '1', '-vf', 'scale=320:-2', '-q:v', '5', '-y', out],
    { timeoutMs: 60_000 },
  )
  return r.code === 0 && (await exists(out)) ? out : null
}
