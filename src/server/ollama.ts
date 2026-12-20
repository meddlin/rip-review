// A second opinion on a commentary from an audio model on an Ollama server (OLLAMA_URL; gemma4:e2b by
// default), for the tracks the audio score in commentary.ts isn't sure of. The model hears a few short clips
// of one track and says whether it's a commentary. It was right on every track of the test disc when it heard
// a whole track's clips at once, and wrong on about one clip in seven heard alone, so it's always asked about
// several (docs/commentary-detection.md).
import { config } from './config'
import { runBuffer } from './util'

export const MODEL_CLIPS = 6
export const MODEL_CLIP_SECONDS = 30

export type ModelOpinion = { commentary: boolean; language: string; evidence: string }

export const modelPrompt = (clips: number) =>
  `These are ${clips} audio clips (${MODEL_CLIP_SECONDS} seconds each) sampled from ONE audio track of a ripped film or TV episode. ` +
  'Is this track an audio COMMENTARY (people such as the director, writers or cast talking about making it, usually over the ' +
  "quieter film), or the film's own SOUNDTRACK (the characters' dialogue, music and effects, in whatever language)? " +
  'Answer with JSON only: {"commentary": true|false, "language": "<spoken language of the main speech>", "evidence": "<short reason>"}'

/** ffmpeg arguments: a 16 kHz mono WAV of `seconds` of audio track `track` from `start`. */
export function clipArgs(file: string, track: number, start: number, seconds = MODEL_CLIP_SECONDS): string[] {
  return ['-v', 'error', '-nostdin', '-ss', start.toFixed(1), '-t', String(seconds), '-i', file, '-map', `0:a:${track}`, '-ac', '1', '-ar', '16000', '-f', 'wav', 'pipe:1']
}

/** The model's answer, or null when it isn't the JSON asked for. */
export function parseOpinion(content: string): ModelOpinion | null {
  try {
    const j = JSON.parse(content.trim().replace(/^```(?:json)?\s*|\s*```$/g, ''))
    if (typeof j.commentary !== 'boolean') return null
    // The evidence is sometimes a list of what it heard: shown as a tooltip, so kept short
    const evidence = (Array.isArray(j.evidence) ? j.evidence.join(' ') : String(j.evidence ?? '')).slice(0, 300)
    return { commentary: j.commentary, language: String(j.language ?? ''), evidence }
  } catch {
    return null
  }
}

export const modelConfigured = () => Boolean(config.ollamaUrl)

/** Ask the model whether audio track `track` of `file` is a commentary, from clips starting at `starts` (seconds). */
export async function askModel(file: string, track: number, starts: number[], signal?: AbortSignal): Promise<ModelOpinion> {
  const clips: string[] = []
  for (const start of starts) {
    const r = await runBuffer('ffmpeg', clipArgs(file, track, start))
    if (r.code !== 0) throw new Error(`ffmpeg couldn't decode the audio: ${r.stderr.trim().split('\n').pop() ?? ''}`)
    clips.push(r.stdout.toString('base64'))
  }
  const body = {
    model: config.ollamaAudioModel,
    stream: false,
    think: false,
    format: 'json',
    // Six 30 s clips are about 4,600 tokens: more than Ollama's default context
    options: { temperature: 0, num_ctx: 8192 },
    messages: [{ role: 'user', content: modelPrompt(clips.length), images: clips }],
  }
  // The first request after the model was unloaded waits for it to load (up to about 40 s on the test server)
  const timeout = AbortSignal.timeout(120_000)
  const res = await fetch(new URL('/api/chat', config.ollamaUrl), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  }).catch((e: Error & { cause?: { code?: string; message?: string } }) => {
    // fetch only says "fetch failed": the reason (ECONNREFUSED, EHOSTUNREACH…) is in its cause
    throw new Error(`couldn't reach ${config.ollamaUrl} (${e.cause?.code ?? e.cause?.message ?? e.message})`)
  })
  if (!res.ok) throw new Error(`${config.ollamaAudioModel} on ${config.ollamaUrl} answered ${res.status}: ${(await res.text()).slice(0, 200)}`)
  const j = (await res.json()) as { message?: { content?: string } }
  const opinion = parseOpinion(j.message?.content ?? '')
  if (!opinion) throw new Error(`${config.ollamaAudioModel} didn't answer in the form asked for.`)
  return opinion
}
