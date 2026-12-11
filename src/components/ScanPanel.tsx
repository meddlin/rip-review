// The Tracker page's Scan mode: read the barcodes on disc cases with the phone's camera (or type them, or use
// a USB barcode scanner, which types them), look each one up in TheDiscDB and add what it finds to the list.
//
// Live scanning needs the camera feed, which browsers only give to pages opened over HTTPS (or on localhost).
// Over plain http:// the page falls back to photos: one taken on the spot, or several chosen from the library.
import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { useRouter } from '@tanstack/react-router'
import { Camera, CameraOff, CircleHelp, CircleX, Images, Info, ListPlus, Search, Undo2, type LucideIcon } from 'lucide-react'
import { ErrorText, Field, Spinner } from '~/components/app'
import { Button, buttonVariants } from '~/components/ui/button'
import { Input } from '~/components/ui/input'
import { NativeSelect, NativeSelectOption } from '~/components/ui/native-select'
import { cn } from '~/lib/utils'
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

  const fileButton = (primary: boolean) =>
    cn(buttonVariants({ variant: primary ? 'default' : 'outline' }), 'relative cursor-pointer has-[:focus-visible]:ring-[3px] has-[:focus-visible]:ring-ring/50 aria-disabled:pointer-events-none aria-disabled:opacity-50')

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">
        Scan the barcode on the back of each case. Discs TheDiscDB knows are added with their title, year and format; for the rest you type the title.
      </p>
      <Field label="Add as" className="w-fit">
        <NativeSelect value={status} onChange={(e) => setStatus(e.target.value as ScanStatus)}>
          {SCAN_STATUSES.map((s) => (
            <NativeSelectOption key={s} value={s}>
              {STATUS_LABEL[s]}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </Field>

      {canLive && <LiveCamera onCode={(code) => scan(code, 'camera')} />}

      <div className="flex flex-wrap items-center gap-2">
        <label className={fileButton(!canLive)} aria-disabled={reading}>
          <Camera aria-hidden />
          Take a photo
          <input type="file" accept="image/*" capture="environment" onChange={readPhotos} disabled={reading} className="sr-only" />
        </label>
        <label className={fileButton(false)} aria-disabled={reading}>
          <Images aria-hidden />
          Choose photos
          <input type="file" accept="image/*" multiple onChange={readPhotos} disabled={reading} className="sr-only" />
        </label>
        {reading && (
          <span className="inline-flex items-center gap-2 text-sm text-muted-foreground">
            <Spinner />
            Reading…
          </span>
        )}
      </div>
      {canLive === false && (
        <span className="text-sm text-muted-foreground">
          For live scanning (point the camera at one case after another), open this page over HTTPS. Over http:// each barcode is a photo; one photo can
          hold several cases.
        </span>
      )}

      <div className="flex flex-wrap items-end gap-2">
        <Field label="Or type the barcode" className="flex-[1_1_200px]">
          <Input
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
            className="font-mono"
          />
        </Field>
        <Button type="button" variant="outline" disabled={!typed.trim()} onClick={submitTyped}>
          <Search />
          Look up
        </Button>
      </div>

      {message &&
        (message.bad ? (
          <ErrorText role="alert">{message.text}</ErrorText>
        ) : (
          <div className="text-sm text-muted-foreground" role="status">
            {message.text}
          </div>
        ))}

      {entries.length > 0 && (
        <div className="flex flex-col gap-2">
          <div className="text-sm font-medium" role="status">
            Scanned {entries.length}: {counts.added} added · {counts.onList} already on the list · {counts.notFound} not found
          </div>
          <ul className="flex flex-col divide-y overflow-hidden rounded-lg border" aria-label="Scanned barcodes">
            {entries.map((e) => (
              <ScanEntry key={e.code} entry={e} status={status} onChange={(patch) => update(e.code, patch)} onRetry={() => retry(e.code)} />
            ))}
          </ul>
        </div>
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
    <div className="flex flex-col gap-3">
      {/* Inline-block so the guide box sits on the picture whatever its shape */}
      <div className="relative inline-block max-w-full self-start overflow-hidden rounded-xl bg-black leading-[0] shadow-md ring-1 ring-black/10 [&[hidden]]:hidden" hidden={!running}>
        <video ref={videoRef} playsInline muted aria-label="Camera" className="block max-h-[55vh] max-w-full" />
        {/* The part of the frame that's searched (readFrame in src/lib/barcode-reader.ts): 90% wide, 50% high, centred */}
        <div
          className={cn(
            'absolute inset-x-[5%] inset-y-1/4 rounded-lg border-2 shadow-[0_0_0_100vmax_rgb(0_0_0/0.35)] transition-colors duration-200',
            last ? 'border-[#3ddc84]' : 'border-white/85',
          )}
          aria-hidden
        />
        {last && (
          <div
            className="camera-flash absolute bottom-3 left-1/2 -translate-x-1/2 animate-in rounded-full bg-black/75 px-3 py-1 font-mono text-sm leading-normal whitespace-nowrap text-white zoom-in-95 fade-in"
            role="status"
          >
            ✓ {last}
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        {running ? (
          <Button type="button" variant="outline" onClick={() => stopRef.current()}>
            <CameraOff />
            Stop camera
          </Button>
        ) : (
          <Button type="button" onClick={start} disabled={starting}>
            {starting ? <Spinner /> : <Camera />}
            {starting ? 'Starting camera…' : 'Start camera'}
          </Button>
        )}
        {running && <span className="text-sm text-muted-foreground">Hold each barcode inside the box. It beeps when it's read.</span>}
      </div>
      {error && <ErrorText role="alert">{error}</ErrorText>}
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
  let icon: { Icon: LucideIcon; className: string } | 'spinner' = 'spinner'
  if (entry.state === 'looking') body = <span className="text-sm text-muted-foreground">Looking up…</span>
  else if (entry.state === 'failed') {
    icon = { Icon: CircleX, className: 'text-destructive' }
    body = (
      <>
        <span className="text-sm text-destructive">Couldn't look it up: {entry.error}</span>
        <Button type="button" size="sm" variant="outline" onClick={onRetry}>
          Try again
        </Button>
      </>
    )
  } else if (entry.state === 'undone' && result?.state === 'added') {
    icon = { Icon: Undo2, className: 'text-muted-foreground' }
    body = <span className="text-sm text-muted-foreground">Taken off the list again: {names(result.added)}</span>
  } else if (result?.state === 'added') {
    icon = result.added.length ? { Icon: ListPlus, className: 'text-success' } : { Icon: Info, className: 'text-primary' }
    body = (
      <>
        <span className="min-w-0 text-sm">
          {result.added.length > 0 && (
            <span className="font-medium text-success">
              ✓ Added {names(result.added)}
              {result.added[0].format && ` · ${FORMAT_LABEL[result.added[0].format]}`}
            </span>
          )}
          {result.skipped.map((s) => (
            <div key={s.name} className="text-muted-foreground">
              {s.reason}
            </div>
          ))}
          {result.release && <div className="text-xs text-muted-foreground">TheDiscDB release: {result.release}</div>}
        </span>
        {result.added.length > 0 && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={busy}
            aria-label={`Undo adding ${names(result.added)}`}
            onClick={() =>
              run(async () => {
                for (const item of result.added) await deleteTrackerItem({ data: { id: item.id } })
                onChange({ state: 'undone' })
              })
            }
          >
            <Undo2 />
            Undo
          </Button>
        )}
      </>
    )
  } else if (result?.state === 'on_list') {
    icon = { Icon: Info, className: 'text-primary' }
    body = <span className="text-sm text-muted-foreground">Already on the list: {result.items.map((i) => `${displayName(i)} (${STATUS_LABEL[i.status]})`).join(', ')}</span>
  } else if (result?.state === 'not_found') {
    icon = { Icon: CircleHelp, className: 'text-amber-500' }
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
  }

  return (
    <li className="flex animate-in flex-wrap items-start gap-x-3 gap-y-1.5 bg-card px-3.5 py-3 fade-in slide-in-from-top-1 max-[520px]:flex-col">
      <span className="flex min-w-[9.5rem] items-center gap-2 pt-1">
        {icon === 'spinner' ? <Spinner className="text-muted-foreground" /> : <icon.Icon className={cn('size-4 shrink-0', icon.className)} aria-hidden />}
        <span className="font-mono text-sm text-muted-foreground">{code}</span>
      </span>
      <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2 self-stretch">{body}</div>
      {error && (
        <ErrorText role="alert" className="basis-full">
          {error}
        </ErrorText>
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
    <div className="flex min-w-0 flex-1 flex-col gap-1.5">
      <span className="text-sm text-muted-foreground">Not in TheDiscDB. What is it?</span>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          aria-label={`Title for barcode ${code}`}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return
            e.preventDefault()
            void add()
          }}
          placeholder="Title (Year)"
          className="h-8 min-w-0 flex-[1_1_160px]"
        />
        <NativeSelect size="sm" aria-label={`Type for barcode ${code}`} value={kind} onChange={(e) => setKind(e.target.value as TrackerKind)}>
          <NativeSelectOption value="movie">Movie</NativeSelectOption>
          <NativeSelectOption value="tv">TV</NativeSelectOption>
        </NativeSelect>
        <Button type="button" size="sm" disabled={adding || !text.trim()} onClick={() => void add()}>
          Add
        </Button>
      </div>
      {error && <ErrorText role="alert">{error}</ErrorText>}
    </div>
  )
}

const names = (items: TrackerItem[]) => items.map(displayName).join(', ')
