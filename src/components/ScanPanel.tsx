// The Tracker page's Scan mode: read the barcodes on disc cases with the phone's camera (or type them, or use
// a USB barcode scanner, which types them), look each one up in TheDiscDB and add what it finds to the list.
//
// Live scanning needs the camera feed, which browsers only give to pages opened over HTTPS (or on localhost).
// Over plain http:// the page falls back to photos: one taken on the spot, or several chosen from the library.
import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { useRouter } from '@tanstack/react-router'
import { cleanBarcode, SCAN_STATUSES, type ScanResult, type ScanStatus } from '~/lib/barcode'
import { errorText } from '~/lib/hooks'
import { displayName, FORMAT_LABEL, parseBulkTitles, STATUS_LABEL, type TrackerItem, type TrackerKind } from '~/lib/tracker'
import { addToTracker, deleteTrackerItem, scanBarcode } from '~/server/fns'

type Entry = {
  code: string
  /** looking: waiting for TheDiscDB; failed: the lookup didn't happen (network, server); undone: added, then taken off again */
  state: 'looking' | 'done' | 'failed' | 'undone'
  result?: ScanResult
  error?: string
}

const loadReader = () => import('~/lib/barcode-reader')

export function ScanPanel() {
  const router = useRouter()
  const [status, setStatus] = useState<ScanStatus>('to_rip')
  const [entries, setEntries] = useState<Entry[]>([])
  const [typed, setTyped] = useState('')
  const [message, setMessage] = useState<{ text: string; bad?: boolean } | null>(null)
  const [reading, setReading] = useState(false)
  // Codes scanned while this panel is open, so the camera seeing the same case again does nothing
  const seen = useRef(new Set<string>())
  const statusRef = useRef(status)
  statusRef.current = status
  // Whether this page may use the camera feed (only over HTTPS or on localhost). Known after the first render.
  const [canLive, setCanLive] = useState<boolean | null>(null)
  useEffect(() => setCanLive(Boolean(window.isSecureContext && navigator.mediaDevices?.getUserMedia)), [])

  const update = (code: string, patch: Partial<Entry>) => setEntries((list) => list.map((e) => (e.code === code ? { ...e, ...patch } : e)))

  /**
   * Take a scanned barcode: check it, list it, and look it up and add it in the background. Returns the
   * barcode as it's kept (cleanBarcode), or null when it isn't one or was already scanned here, so nothing
   * happened. Returns before the lookup ends, so the next case can be scanned (or typed) straight away.
   */
  const scan = (raw: string, from: 'camera' | 'photo' | 'typed'): string | null => {
    let code: string
    try {
      code = cleanBarcode(raw)
    } catch (e) {
      // A misread from the camera is just ignored; the next frame will do better
      if (from !== 'camera') setMessage({ text: errorText(e), bad: true })
      return null
    }
    if (seen.current.has(code)) {
      if (from !== 'camera') setMessage({ text: `${code} is already scanned (below).` })
      return null
    }
    seen.current.add(code)
    setMessage(null)
    setEntries((list) => [{ code, state: 'looking' }, ...list])
    void lookUp(code)
    return code
  }

  const lookUp = async (code: string) => {
    try {
      const result = await scanBarcode({ data: { code, status: statusRef.current } })
      update(code, { state: 'done', result })
      if (result.state === 'added' && result.added.length) await router.invalidate()
    } catch (e) {
      update(code, { state: 'failed', error: errorText(e) })
    }
  }

  const submitTyped = () => {
    if (scan(typed, 'typed')) setTyped('')
  }

  const retry = (code: string) => {
    seen.current.delete(code)
    setEntries((list) => list.filter((e) => e.code !== code))
    scan(code, 'typed')
  }

  const readPhotos = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = [...(e.target.files ?? [])]
    e.target.value = '' // so choosing the same photo again still counts as a change
    if (!files.length) return
    setReading(true)
    setMessage(null)
    let unread = 0
    try {
      const reader = await loadReader()
      for (const file of files) {
        try {
          const codes = await reader.readPhoto(file)
          if (!codes.length) unread++
          for (const code of codes) scan(code, 'photo')
        } catch {
          unread++
        }
      }
    } catch (err) {
      setMessage({ text: `Couldn't load the barcode reader: ${errorText(err)}`, bad: true })
      return
    } finally {
      setReading(false)
    }
    if (unread) {
      const which = files.length === 1 ? 'that photo' : `${unread} of the ${files.length} photos`
      setMessage({ text: `No barcode found in ${which}. Get close enough that the barcode fills about a third of the picture, and keep it sharp.`, bad: true })
    }
  }

  const counts = { added: 0, onList: 0, notFound: 0 }
  for (const e of entries) {
    if (e.state !== 'done' || !e.result) continue
    if (e.result.state === 'added') {
      counts.added += e.result.added.length
      counts.onList += e.result.skipped.length
    } else if (e.result.state === 'on_list') counts.onList++
    else counts.notFound++
  }

  return (
    <div className="stack scan">
      <p className="muted" style={{ margin: 0 }}>
        Scan the barcode on the back of each case. Discs TheDiscDB knows are added with their title, year and format; for the rest you type the title.
      </p>
      <div className="row" style={{ alignItems: 'flex-end' }}>
        <label>
          Add as
          <select value={status} onChange={(e) => setStatus(e.target.value as ScanStatus)}>
            {SCAN_STATUSES.map((s) => (
              <option key={s} value={s}>
                {STATUS_LABEL[s]}
              </option>
            ))}
          </select>
        </label>
      </div>

      {canLive && <LiveCamera onCode={(code) => scan(code, 'camera')} />}

      <div className="row">
        <label className={`button file-button ${canLive ? '' : 'primary'}`} aria-disabled={reading}>
          Take a photo
          <input type="file" accept="image/*" capture="environment" onChange={readPhotos} disabled={reading} className="visually-hidden" />
        </label>
        <label className="button file-button" aria-disabled={reading}>
          Choose photos
          <input type="file" accept="image/*" multiple onChange={readPhotos} disabled={reading} className="visually-hidden" />
        </label>
        {reading && <span className="muted">Reading…</span>}
      </div>
      {canLive === false && (
        <span className="muted">
          For live scanning (point the camera at one case after another), open this page over HTTPS. Over http:// each barcode is a photo; one photo can
          hold several cases.
        </span>
      )}

      <div className="row" style={{ alignItems: 'flex-end' }}>
        <label style={{ flex: '1 1 200px' }}>
          Or type the barcode
          <input
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return
              e.preventDefault()
              submitTyped()
            }}
            inputMode="numeric"
            enterKeyHint="search"
            autoComplete="off"
            placeholder="12 or 13 digits"
          />
        </label>
        <button type="button" disabled={!typed.trim()} onClick={submitTyped}>
          Look up
        </button>
      </div>

      {message && (
        <div className={message.bad ? 'error' : 'muted'} role={message.bad ? 'alert' : 'status'}>
          {message.text}
        </div>
      )}

      {entries.length > 0 && (
        <>
          <div className="muted" role="status">
            Scanned {entries.length}: {counts.added} added · {counts.onList} already on the list · {counts.notFound} not found
          </div>
          <ul className="scan-results" aria-label="Scanned barcodes">
            {entries.map((e) => (
              <ScanEntry key={e.code} entry={e} status={status} onChange={(patch) => update(e.code, patch)} onRetry={() => retry(e.code)} />
            ))}
          </ul>
        </>
      )}
    </div>
  )
}

/** The camera feed, read several times a second while it runs. */
function LiveCamera({ onCode }: { onCode: (code: string) => string | null }) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const [running, setRunning] = useState(false)
  const [starting, setStarting] = useState(false)
  const [error, setError] = useState('')
  const [last, setLast] = useState<string | null>(null)
  const stopRef = useRef<() => void>(() => {})
  const onCodeRef = useRef(onCode)
  onCodeRef.current = onCode

  useEffect(() => () => stopRef.current(), [])

  const start = async () => {
    // First, while the tap still counts: browsers only allow sound that starts from one
    const sound = makeBeep()
    setError('')
    setStarting(true)
    let stream: MediaStream | null = null
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false,
      })
      const reader = await loadReader()
      await reader.warmUp()
      const video = videoRef.current
      if (!video) throw new Error('The page changed while the camera was starting.')
      video.srcObject = stream
      await video.play()
      const canvas = document.createElement('canvas')
      let live = true
      let timer: ReturnType<typeof setTimeout> | undefined
      let flash: ReturnType<typeof setTimeout> | undefined
      const tick = async () => {
        if (!live) return
        const read = await reader.readFrame(video, canvas).catch(() => null)
        const code = live && read ? onCodeRef.current(read) : null
        if (code) {
          sound.beep()
          setLast(code)
          clearTimeout(flash)
          flash = setTimeout(() => setLast(null), 1500)
        }
        if (live) timer = setTimeout(tick, 120)
      }
      const held = stream
      stopRef.current = () => {
        live = false
        clearTimeout(timer)
        clearTimeout(flash)
        for (const t of held.getTracks()) t.stop()
        sound.close()
        video.srcObject = null
        setRunning(false)
        setLast(null)
      }
      setRunning(true)
      void tick()
    } catch (e) {
      for (const t of stream?.getTracks() ?? []) t.stop()
      sound.close()
      setError(cameraError(e))
    } finally {
      setStarting(false)
    }
  }

  return (
    <div className="stack">
      <div className="camera" hidden={!running}>
        <video ref={videoRef} playsInline muted aria-label="Camera" />
        <div className={`guide ${last ? 'hit' : ''}`} aria-hidden />
        {last && (
          <div className="camera-flash" role="status">
            ✓ {last}
          </div>
        )}
      </div>
      <div className="row">
        {running ? (
          <button type="button" onClick={() => stopRef.current()}>
            Stop camera
          </button>
        ) : (
          <button type="button" className="primary" onClick={start} disabled={starting}>
            {starting ? 'Starting camera…' : 'Start camera'}
          </button>
        )}
        {running && <span className="muted">Hold each barcode inside the box. It beeps when it's read.</span>}
      </div>
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
    </div>
  )
}

function cameraError(e: unknown) {
  const name = (e as { name?: string })?.name
  if (name === 'NotAllowedError' || name === 'SecurityError')
    return "The camera is blocked for this page. Allow it in the browser's settings for this site (on iPhone: the aA button, then Website Settings, then Camera), or use Take a photo."
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No camera found. Use Take a photo or Choose photos instead.'
  if (name === 'NotReadableError') return 'The camera is in use by another app. Close it and try again.'
  return `Couldn't start the camera: ${errorText(e)}`
}

/**
 * A short beep for each barcode read. Made on the Start tap, since browsers only allow sound after one, and
 * closed when the camera stops (phones allow only a few open at once). Silent where sound isn't available.
 */
function makeBeep() {
  let ctx: AudioContext
  try {
    ctx = new AudioContext()
    void ctx.resume()
  } catch {
    return { beep: () => {}, close: () => {} }
  }
  return {
    beep() {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.frequency.value = 1500
      gain.gain.value = 0.08
      osc.connect(gain).connect(ctx.destination)
      osc.start()
      osc.stop(ctx.currentTime + 0.08)
    },
    close: () => void ctx.close().catch(() => {}),
  }
}

/** One scanned barcode and what came of it, with Undo for added titles and a title box for unknown ones. */
function ScanEntry({ entry, status, onChange, onRetry }: { entry: Entry; status: ScanStatus; onChange: (patch: Partial<Entry>) => void; onRetry: () => void }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const { code, result } = entry

  const run = async (f: () => Promise<void>) => {
    setBusy(true)
    setError('')
    try {
      await f()
      await router.invalidate()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  let body
  if (entry.state === 'looking') body = <span className="muted">Looking up…</span>
  else if (entry.state === 'failed')
    body = (
      <>
        <span className="error">Couldn't look it up: {entry.error}</span>
        <button type="button" className="small" onClick={onRetry}>
          Try again
        </button>
      </>
    )
  else if (entry.state === 'undone' && result?.state === 'added') body = <span className="muted">Taken off the list again: {names(result.added)}</span>
  else if (result?.state === 'added')
    body = (
      <>
        <span>
          {result.added.length > 0 && (
            <span className="ok">
              ✓ Added {names(result.added)}
              {result.added[0].format && ` · ${FORMAT_LABEL[result.added[0].format]}`}
            </span>
          )}
          {result.skipped.map((s) => (
            <div key={s.name} className="muted">
              {s.reason}
            </div>
          ))}
          {result.release && <div className="muted">TheDiscDB release: {result.release}</div>}
        </span>
        {result.added.length > 0 && (
          <button
            type="button"
            className="small"
            disabled={busy}
            aria-label={`Undo adding ${names(result.added)}`}
            onClick={() =>
              run(async () => {
                for (const item of result.added) await deleteTrackerItem({ data: { id: item.id } })
                onChange({ state: 'undone' })
              })
            }
          >
            Undo
          </button>
        )}
      </>
    )
  else if (result?.state === 'on_list')
    body = <span className="muted">Already on the list: {result.items.map((i) => `${displayName(i)} (${STATUS_LABEL[i.status]})`).join(', ')}</span>
  else if (result?.state === 'not_found')
    body = (
      <NotFound
        code={code}
        status={status}
        onAdd={(added) => {
          onChange({ result: { code, state: 'added', release: '', added, skipped: [] } })
          void router.invalidate()
        }}
      />
    )

  return (
    <li>
      <span className="code">{code}</span>
      <div className="row" style={{ flex: 1, justifyContent: 'space-between', minWidth: 0, alignSelf: 'stretch' }}>
        {body}
      </div>
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
    </li>
  )
}

/** A barcode TheDiscDB doesn't know: type the title ("Title (Year)" works) and add it with the barcode kept. */
function NotFound({ code, status, onAdd }: { code: string; status: ScanStatus; onAdd: (added: TrackerItem[]) => void }) {
  const [text, setText] = useState('')
  const [kind, setKind] = useState<TrackerKind>('movie')
  const [error, setError] = useState('')
  const [adding, setAdding] = useState(false)
  const add = async () => {
    const [parsed] = parseBulkTitles(text)
    if (!parsed) return setError('Type the title first.')
    setAdding(true)
    setError('')
    try {
      const r = await addToTracker({ data: { items: [{ kind, title: parsed.title, year: parsed.year, edition: '', format: '', status, issue: '', notes: '', upc: code }] } })
      if (r.added.length) onAdd(r.added)
      else setError(r.skipped[0] ? `${r.skipped[0].reason}.` : 'Nothing was added.')
    } catch (e) {
      setError(errorText(e))
    } finally {
      setAdding(false)
    }
  }
  return (
    <div className="stack" style={{ flex: 1, gap: '0.3rem' }}>
      <span className="muted">Not in TheDiscDB. What is it?</span>
      <div className="row">
        <input
          aria-label={`Title for barcode ${code}`}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return
            e.preventDefault()
            void add()
          }}
          placeholder="Title (Year)"
          style={{ flex: '1 1 160px', minWidth: 0 }}
        />
        <select aria-label={`Type for barcode ${code}`} value={kind} onChange={(e) => setKind(e.target.value as TrackerKind)}>
          <option value="movie">Movie</option>
          <option value="tv">TV</option>
        </select>
        <button type="button" className="small primary" disabled={adding || !text.trim()} onClick={() => void add()}>
          Add
        </button>
      </div>
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
    </div>
  )
}

const names = (items: TrackerItem[]) => items.map(displayName).join(', ')
