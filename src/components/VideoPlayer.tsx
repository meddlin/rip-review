import { useEffect, useRef, useState } from 'react'

type Info = { duration: number | null; hdr: boolean; audio: { index: number; label: string }[] }

/** The title as a streamed MP4 from `start` seconds (src/routes/api/preview.ts). */
export function previewUrl(id: string, rel: string, start: number, audio: number) {
  return `/api/preview?id=${encodeURIComponent(id)}&f=${encodeURIComponent(rel)}&t=${Math.round(start)}&a=${audio}`
}

/** 1:02:03, or 2:03 under an hour */
export function clock(seconds: number) {
  const s = Math.max(0, Math.floor(seconds))
  const mmss = `${String(Math.floor((s % 3600) / 60)).padStart(s >= 3600 ? 2 : 1, '0')}:${String(s % 60).padStart(2, '0')}`
  return s >= 3600 ? `${Math.floor(s / 3600)}:${mmss}` : mmss
}

/**
 * Watch one title in a dialog. The server transcodes as it streams, so the browser can't seek by itself:
 * seeking (the bar, the jump buttons, ← / →) asks for a new stream from that point.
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
    }
  }, [])

  const seek = (to: number) => {
    const t = Math.min(Math.max(0, to), Math.max(0, duration - 1))
    setError('')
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
    const box = video.current!.parentElement!
    if (document.fullscreenElement) void document.exitFullscreen()
    else void box.requestFullscreen?.().catch(() => {})
  }

  const shown = drag ?? pos
  return (
    <dialog
      ref={dialog}
      className="player"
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
      <div className="screen">
        <video
          ref={video}
          src={`${previewUrl(id, row.rel, from, audio)}&take=${take}`}
          autoPlay
          playsInline
          onClick={toggle}
          onDoubleClick={fullscreen}
          onTimeUpdate={(e) => setPos(from + e.currentTarget.currentTime)}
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
        {waiting && !error && <div className="overlay">Loading…</div>}
        {error && <div className="overlay error">{error}</div>}
      </div>
      <div className="controls">
        <button className="small" onClick={toggle} aria-label={playing ? 'Pause' : 'Play'} title="Play / pause (space)">
          {playing ? '❚❚' : '▶'}
        </button>
        <span className="num time">
          {clock(shown)} / {clock(duration)}
        </span>
        <input
          type="range"
          aria-label="Position"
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
      <div className="controls">
        <button className="small" onClick={() => seek(pos - 60)} title="Back a minute (shift + ←)">−1m</button>
        <button className="small" onClick={() => seek(pos - 10)} title="Back 10 seconds (←)">−10s</button>
        <button className="small" onClick={() => seek(pos + 10)} title="Forward 10 seconds (→)">+10s</button>
        <button className="small" onClick={() => seek(pos + 60)} title="Forward a minute (shift + →)">+1m</button>
        <button className="small" onClick={() => seek(pos + 300)} title="Forward 5 minutes">+5m</button>
        {info && info.audio.length > 1 ? (
          <select
            aria-label="Audio track"
            value={audio}
            onChange={(e) => {
              setAudio(Number(e.target.value))
              seek(pos)
            }}
          >
            {info.audio.map((a) => (
              <option key={a.index} value={a.index}>
                Audio {a.index + 1}: {a.label}
              </option>
            ))}
          </select>
        ) : (
          info && <span className="muted">{info.audio[0]?.label ?? 'No audio'}</span>
        )}
        <span className="spacer" />
        <button className="small" onClick={fullscreen} title="Full screen (f)">⛶</button>
        <button className="small" onClick={onClose}>Close</button>
      </div>
      <div className="muted caption">
        {row.rel}
        {info && info.audio.length > 1 && ` · ${info.audio.length} audio tracks`}
        {info?.hdr && ' · HDR, shown tone-mapped'} · preview quality (540p)
      </div>
    </dialog>
  )
}
