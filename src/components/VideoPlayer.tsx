import { useEffect, useRef, useState } from 'react'
import { AudioLines, CircleAlert, FastForward, Loader2, Maximize, Pause, Play, Rewind, RotateCcw, RotateCw, X } from 'lucide-react'
import { Button } from '~/components/ui/button'
import { NativeSelect, NativeSelectOption } from '~/components/ui/native-select'

/** Ghost buttons on the player's dark background. */
export const darkButton = 'text-white/85 hover:bg-white/10 hover:text-white dark:hover:bg-white/10'

type Info = { duration: number | null; hdr: boolean; audio: { index: number; label: string }[] }

/** The title as a streamed MP4 from `start` seconds (src/routes/api/preview.ts). */
export function previewUrl(id: string, rel: string, start: number, audio: number) {
  return `/api/preview?id=${encodeURIComponent(id)}&f=${encodeURIComponent(rel)}&t=${Math.round(start)}&a=${audio}`
}

/**
 * The title as an HLS playlist, for Safari, which won't play the MP4 stream. `player` is a random id for
 * this player, which the server uses for its ffmpeg (src/server/hls.ts).
 */
export function hlsUrl(id: string, rel: string, audio: number, player: string) {
  return `/api/preview?id=${encodeURIComponent(id)}&f=${encodeURIComponent(rel)}&a=${audio}&hls=${player}`
}

/** Whether this browser plays HLS itself (Safari, and browsers on iPhone and iPad). */
export const playsHls = () => document.createElement('video').canPlayType('application/vnd.apple.mpegurl') !== ''

/** A random player id. (Not crypto.randomUUID, which a page served over plain HTTP doesn't have.) */
const newPlayerId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('')

/** 1:02:03, or 2:03 under an hour */
export function clock(seconds: number) {
  const s = Math.max(0, Math.floor(seconds))
  const mmss = `${String(Math.floor((s % 3600) / 60)).padStart(s >= 3600 ? 2 : 1, '0')}:${String(s % 60).padStart(2, '0')}`
  return s >= 3600 ? `${Math.floor(s / 3600)}:${mmss}` : mmss
}

/**
 * Watch one title in a dialog. The server transcodes as it streams, so the browser can't seek by itself:
 * seeking (the bar, the jump buttons, ← / →) asks for a new stream from that point. Safari gets HLS
 * instead, which seeks like an ordinary video.
 */
export function VideoPlayer({
  id,
  row,
  start = 0,
  audio: startAudio = 0,
  onClose,
}: {
  id: string
  row: { rel: string; length: number | null }
  start?: number
  audio?: number // audio track to start with (0-based)
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const [info, setInfo] = useState<Info | null>(null)
  const [from, setFrom] = useState(start) // where the current stream starts
  const [audio, setAudio] = useState(startAudio)
  const [take, setTake] = useState(0) // a new stream even when seeking to where the current one started
  const [pos, setPos] = useState(start)
  const [drag, setDrag] = useState<number | null>(null)
  const [playing, setPlaying] = useState(false)
  const [waiting, setWaiting] = useState(true)
  const [error, setError] = useState('')
  const [hls] = useState(playsHls)
  const [player] = useState(newPlayerId)
  const resumeAt = useRef(start) // HLS: where to go once the playlist has loaded
  const duration = info?.duration ?? row.length ?? 0

  useEffect(() => {
    if (!dialog.current!.open) dialog.current!.showModal()
  }, [])

  useEffect(() => {
    let live = true
    fetch(`/api/preview?id=${encodeURIComponent(id)}&f=${encodeURIComponent(row.rel)}&info`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => live && j && setInfo(j))
      .catch(() => {})
    return () => {
      live = false
    }
  }, [id, row.rel])

  // Stop the download (and the server's ffmpeg) when the player closes
  // (React clears the ref before this cleanup runs, so hold on to the element.) Browsers don't always stop
  // loading a removed <video>.
  useEffect(() => {
    const v = video.current!
    return () => {
      v.pause()
      v.removeAttribute('src')
      v.load()
      if (hls) void fetch(`/api/preview?hls=${player}`, { method: 'DELETE', keepalive: true }).catch(() => {})
    }
  }, [hls, player])

  const seek = (to: number) => {
    const t = Math.min(Math.max(0, to), Math.max(0, duration - 1))
    setError('')
    if (hls) {
      video.current!.currentTime = t
      setPos(t)
      return
    }
    setWaiting(true)
    setFrom(t)
    setPos(t)
    setTake((n) => n + 1)
  }
  const toggle = () => {
    const v = video.current!
    if (v.paused) void v.play().catch(() => {})
    else v.pause()
  }
  const fullscreen = () => {
    const v = video.current! as HTMLVideoElement & { webkitEnterFullscreen?: () => void }
    const box = v.parentElement!
    if (document.fullscreenElement) void document.exitFullscreen()
    else if (box.requestFullscreen) void box.requestFullscreen().catch(() => {})
    else v.webkitEnterFullscreen?.() // iPhone: only the video itself goes full screen
  }

  const shown = drag ?? pos
  return (
    <dialog
      ref={dialog}
      className="m-auto w-[95vw] max-w-[min(1280px,95vw)] rounded-xl border border-white/10 bg-zinc-950 p-3 text-white shadow-2xl"
      onClose={onClose}
      onClick={(e) => e.target === dialog.current && onClose()}
      onKeyDown={(e) => {
        if ((e.target as HTMLElement).matches('input, select')) return
        const step = e.shiftKey ? 60 : 10
        if (e.key === ' ' || e.key === 'k') toggle()
        else if (e.key === 'ArrowLeft') seek(pos - step)
        else if (e.key === 'ArrowRight') seek(pos + step)
        else if (e.key === 'f') fullscreen()
        else return
        e.preventDefault()
      }}
    >
      <div className="relative overflow-hidden rounded-lg bg-black leading-none [&:fullscreen_video]:h-full [&:fullscreen_video]:max-h-none">
        <video
          ref={video}
          className="block aspect-video max-h-[calc(90vh-8rem)] w-full cursor-pointer object-contain"
          src={hls ? hlsUrl(id, row.rel, audio, player) : `${previewUrl(id, row.rel, from, audio)}&take=${take}`}
          autoPlay
          playsInline
          onClick={toggle}
          onDoubleClick={fullscreen}
          onLoadedMetadata={(e) => {
            if (hls && resumeAt.current > 0) e.currentTarget.currentTime = resumeAt.current
            resumeAt.current = 0
          }}
          onTimeUpdate={(e) => setPos((hls ? 0 : from) + e.currentTarget.currentTime)}
          onCanPlay={() => setWaiting(false)} // autoplay may be refused (iPhone, iPad): then it waits for ▶
          onPlaying={() => setWaiting(false)}
          onWaiting={() => setWaiting(true)}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => setPlaying(false)}
          onError={() => {
            setWaiting(false)
            setError("Couldn't play this title. The file may be damaged or still being written.")
          }}
        />
        {waiting && !error && (
          <div className="pointer-events-none absolute inset-0 grid place-items-center">
            <span className="inline-flex items-center gap-2 rounded-full bg-black/60 px-3 py-1.5 text-sm leading-normal backdrop-blur">
              <Loader2 className="size-4 animate-spin" aria-hidden />
              Loading…
            </span>
          </div>
        )}
        {error && (
          <div className="pointer-events-none absolute inset-0 grid place-items-center p-4 text-center">
            <span className="flex max-w-md items-start gap-2 rounded-lg bg-black/70 px-4 py-3 text-sm leading-normal text-red-300">
              <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
              {error}
            </span>
          </div>
        )}
      </div>
      <div className="mt-3 flex items-center gap-3">
        <Button size="icon" className="rounded-full bg-white text-zinc-950 hover:bg-white/85" onClick={toggle} aria-label={playing ? 'Pause' : 'Play'} title="Play / pause (space)">
          {playing ? <Pause className="fill-current" /> : <Play className="fill-current" />}
        </Button>
        <span className="min-w-[8.5em] text-sm whitespace-nowrap text-white/80 tabular-nums">
          {clock(shown)} / {clock(duration)}
        </span>
        <input
          type="range"
          aria-label="Position"
          className="h-1.5 min-w-0 flex-1 cursor-pointer"
          min={0}
          max={Math.max(1, Math.floor(duration))}
          step={1}
          value={Math.floor(shown)}
          onChange={(e) => setDrag(Number(e.target.value))}
          onPointerUp={(e) => {
            seek(Number(e.currentTarget.value))
            setDrag(null)
          }}
          onKeyUp={(e) => {
            if (drag !== null) {
              seek(drag)
              setDrag(null)
            }
            e.stopPropagation()
          }}
        />
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1">
        <Button size="sm" variant="ghost" className={darkButton} onClick={() => seek(pos - 60)} title="Back a minute (shift + ←)">
          <Rewind />
          −1m
        </Button>
        <Button size="sm" variant="ghost" className={darkButton} onClick={() => seek(pos - 10)} title="Back 10 seconds (←)">
          <RotateCcw />
          −10s
        </Button>
        <Button size="sm" variant="ghost" className={darkButton} onClick={() => seek(pos + 10)} title="Forward 10 seconds (→)">
          +10s
          <RotateCw />
        </Button>
        <Button size="sm" variant="ghost" className={darkButton} onClick={() => seek(pos + 60)} title="Forward a minute (shift + →)">
          +1m
          <FastForward />
        </Button>
        <Button size="sm" variant="ghost" className={darkButton} onClick={() => seek(pos + 300)} title="Forward 5 minutes">
          +5m
          <FastForward />
        </Button>
        {info && info.audio.length > 1 ? (
          <NativeSelect
            size="sm"
            aria-label="Audio track"
            className="ml-1 max-w-[24rem] border-white/15 bg-white/5 text-white hover:bg-white/10 dark:bg-white/5 dark:hover:bg-white/10"
            value={audio}
            onChange={(e) => {
              setAudio(Number(e.target.value))
              if (hls) resumeAt.current = pos // a new playlist, from the start
              else seek(pos)
            }}
          >
            {info.audio.map((a) => (
              <NativeSelectOption key={a.index} value={a.index}>
                Audio {a.index + 1}: {a.label}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        ) : (
          info && (
            <span className="ml-2 inline-flex items-center gap-1.5 text-sm text-white/60">
              <AudioLines className="size-4" aria-hidden />
              {info.audio[0]?.label ?? 'No audio'}
            </span>
          )
        )}
        <span className="flex-1" />
        <Button size="icon-sm" variant="ghost" className={darkButton} onClick={fullscreen} title="Full screen (f)" aria-label="Full screen">
          <Maximize />
        </Button>
        <Button size="sm" variant="ghost" className={darkButton} onClick={onClose}>
          <X />
          Close
        </Button>
      </div>
      <div className="mt-2 truncate px-1 text-xs text-white/50">
        {row.rel}
        {info && info.audio.length > 1 && ` · ${info.audio.length} audio tracks`}
        {info?.hdr && ' · HDR, shown tone-mapped'} · preview quality (540p)
      </div>
    </dialog>
  )
}
