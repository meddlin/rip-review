// Saving a title with only some of its audio tracks, e.g. a disc's commentary playlist kept as a bonus
// feature with just the commentary, or a movie without its dubbed languages. ffmpeg copies the video, the
// chosen audio tracks, subtitles, chapters and attachments into a new file as they are (no re-encoding), so
// it takes about as long as copying the file.
import { runStreaming } from './util'

/**
 * ffmpeg arguments that copy `src` to `dest` with only audio tracks `audio` (0-based, as ffprobe counts a
 * file's audio tracks). The first one kept becomes the default track. The format follows dest's extension.
 */
export function keepAudioArgs(src: string, dest: string, audio: number[]): string[] {
  return [
    '-v', 'error', '-nostdin', '-nostats', '-n',
    '-progress', 'pipe:1',
    '-i', src,
    '-map', '0:v', ...audio.flatMap((a) => ['-map', `0:a:${a}`]), '-map', '0:s?', '-map', '0:t?',
    '-c', 'copy',
    ...audio.flatMap((_, k) => [`-disposition:a:${k}`, k === 0 ? 'default' : '0']),
    dest,
  ]
}

/** "-progress" output: how far into the title ffmpeg has written, in seconds (out_time_ms is also microseconds). */
export function parseProgressSeconds(line: string): number | null {
  const m = line.match(/^out_time_(?:us|ms)=(\d+)$/)
  return m ? Number(m[1]) / 1e6 : null
}

/** Write a copy of `src` with only audio tracks `audio` to `dest` (which must not exist), reporting 0-1. */
export async function keepAudio(src: string, dest: string, audio: number[], duration: number | null, onProgress: (fraction: number) => void) {
  const r = await runStreaming('ffmpeg', keepAudioArgs(src, dest, audio), (line) => {
    const s = parseProgressSeconds(line.trim())
    if (s !== null && duration) onProgress(Math.min(1, s / duration))
  })
  if (r.code !== 0) throw new Error(`ffmpeg failed (${r.code}): ${r.stderr.trim().slice(-500) || 'no error message'}`)
}
