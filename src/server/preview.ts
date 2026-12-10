// Watching a ripped title in the browser. Rips are MKVs with codecs browsers can't play (TrueHD/DTS audio,
// HEVC/HDR or MPEG-2 video), so ffmpeg turns them into a small H.264/AAC MP4 as they're watched, from any
// point. Nothing is written to disk: the MP4 is streamed straight to the browser and ffmpeg stops when the
// player is closed. Safari won't play a stream like this, so it gets HLS instead (hls.ts).
import { spawn, type ChildProcess } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { run } from './util'

export type AudioTrack = { index: number; label: string }
export type PreviewInfo = { duration: number | null; hdr: boolean; audio: AudioTrack[] }

const CHANNELS: Record<number, string> = { 1: 'mono', 2: 'stereo', 6: '5.1', 8: '7.1' }
const CODECS: Record<string, string> = { truehd: 'TrueHD', dts: 'DTS', ac3: 'Dolby Digital', eac3: 'Dolby Digital Plus', aac: 'AAC', flac: 'FLAC', pcm_s16le: 'PCM', pcm_s24le: 'PCM', pcm_bluray: 'PCM', mp2: 'MP2', opus: 'Opus' }

/** "English · Commentary · DTS-HD MA 5.1": what a player's audio menu shows for one track. */
export function audioLabel(s: { codec_name?: string; profile?: string; channels?: number; tags?: Record<string, string> }) {
  const tags = Object.fromEntries(Object.entries(s.tags ?? {}).map(([k, v]) => [k.toLowerCase(), v]))
  let codec = CODECS[s.codec_name ?? ''] ?? (s.codec_name ?? '').toUpperCase()
  if (s.codec_name === 'dts' && s.profile && s.profile !== 'DTS') codec = s.profile // DTS-HD MA, DTS:X…
  const lang = tags.language && tags.language !== 'und' ? languageName(tags.language) : ''
  const channels = s.channels ? (CHANNELS[s.channels] ?? `${s.channels} ch`) : ''
  return [lang, tags.title, [codec, channels].filter(Boolean).join(' ')].filter(Boolean).join(' · ') || 'Audio'
}

function languageName(code: string) {
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) ?? code
  } catch {
    return code
  }
}

const infoCache = new Map<string, PreviewInfo>()

/**
 * Length, whether the video is HDR (needs tone mapping to look right), and the audio tracks. Cached by
 * path+size+mtime: the review page's save preview checks the audio tracks on every change.
 */
export async function previewInfo(file: string): Promise<PreviewInfo> {
  let key: string | null = null
  try {
    const st = await fs.stat(file)
    key = `${file}:${st.size}:${st.mtimeMs}`
  } catch {}
  const hit = key && infoCache.get(key)
  if (hit) return hit
  const info = await readInfo(file)
  if (key && info.duration !== null) infoCache.set(key, info) // not a failed read: try again next time
  return info
}

async function readInfo(file: string): Promise<PreviewInfo> {
  const r = await run(
    'ffprobe',
    ['-v', 'error', '-show_entries', 'format=duration:stream=index,codec_type,codec_name,profile,channels,color_transfer:stream_tags=language,title', '-of', 'json', file],
    { timeoutMs: 60_000 },
  )
  try {
    const j = JSON.parse(r.stdout)
    const streams: any[] = j.streams ?? []
    const video = streams.find((s) => s.codec_type === 'video')
    const d = Number(j.format?.duration)
    return {
      duration: Number.isFinite(d) ? d : null,
      hdr: ['smpte2084', 'arib-std-b67'].includes(video?.color_transfer),
      audio: streams.filter((s) => s.codec_type === 'audio').map((s, index) => ({ index, label: audioLabel(s) })),
    }
  } catch {
    return { duration: null, hdr: false, audio: [] }
  }
}

/** Preview height: small enough for ffmpeg to keep up with a 4K source on a modest VM. */
const HEIGHT = 540

/** The video filters: deinterlace, shrink, and tone map HDR. */
export function previewFilters(hdr: boolean) {
  return [
    'bwdif=deint=interlaced', // DVDs are interlaced; progressive frames pass through untouched
    `scale=-2:${HEIGHT}`,
    // HDR (4K Blu-ray) looks grey and washed out unless it's tone mapped to SDR
    ...(hdr ? ['zscale=t=linear:npl=100', 'format=gbrpf32le', 'zscale=p=bt709', 'tonemap=hable:desat=0', 'zscale=t=bt709:m=bt709:r=tv'] : []),
    'format=yuv420p',
  ].join(',')
}

/** ffmpeg arguments for a fragmented (streamable) MP4 of `file` from `start` seconds, with audio track `audio`. */
export function previewArgs(file: string, { start, audio, hdr }: { start: number; audio: number; hdr: boolean }): string[] {
  return [
    '-v', 'error', '-nostdin',
    '-ss', Math.max(0, start).toFixed(1),
    '-i', file,
    '-map', '0:v:0', '-map', `0:a:${audio}?`,
    '-sn', '-dn',
    '-vf', previewFilters(hdr),
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26', '-g', '48',
    '-c:a', 'aac', '-ac', '2', '-b:a', '160k',
    '-movflags', 'frag_keyframe+empty_moov+default_base_moof',
    '-f', 'mp4', 'pipe:1',
  ]
}

// Each preview keeps an ffmpeg busy. Seeking starts a new one, so only the newest few are kept running in
// case a browser leaves an old request open.
const MAX_RUNNING = 2
const running: ChildProcess[] = []

/** Stream a preview. ffmpeg is stopped when the browser goes away (`signal`) or the stream is cancelled. */
export function previewStream(file: string, opts: { start: number; audio: number; hdr: boolean }, signal?: AbortSignal): ReadableStream<Uint8Array> {
  const child = spawn('ffmpeg', previewArgs(file, opts), { stdio: ['ignore', 'pipe', 'pipe'] })
  running.push(child)
  while (running.length > MAX_RUNNING) running.shift()!.kill('SIGKILL')
  const stop = () => {
    child.kill('SIGKILL')
    const i = running.indexOf(child)
    if (i >= 0) running.splice(i, 1)
  }
  signal?.addEventListener('abort', stop, { once: true })
  child.stderr!.on('data', () => {}) // ffmpeg would block on a full stderr pipe
  let closed = false
  return new ReadableStream<Uint8Array>({
    start(controller) {
      child.stdout!.on('data', (chunk: Buffer) => {
        if (closed) return
        controller.enqueue(new Uint8Array(chunk))
        // Let the browser's reading pace ffmpeg instead of buffering the whole film in memory
        if ((controller.desiredSize ?? 1) <= 0) child.stdout!.pause()
      })
      child.on('close', () => {
        stop()
        if (!closed) {
          closed = true
          controller.close()
        }
      })
      child.on('error', (e) => {
        stop()
        if (!closed) {
          closed = true
          controller.error(e)
        }
      })
    },
    pull() {
      child.stdout!.resume()
    },
    cancel() {
      closed = true
      stop()
    },
  }, { highWaterMark: 64 })
}
