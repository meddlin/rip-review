import { useEffect, useState } from 'react'
import { createFileRoute, useRouter } from '@tanstack/react-router'
import { errorText, useAsync, useDebounced } from '~/lib/hooks'
import { formatSize } from '~/lib/media'
import { regionOfSerial, redumpSearchUrl } from '~/lib/ps2'
import { checkGameRip, checkGameTarget, getGameRip, rejectRip, saveGame } from '~/server/fns'

export const Route = createFileRoute('/game/$id')({
  loader: ({ params }) => getGameRip({ data: { id: params.id } }),
  component: GameReview,
  errorComponent: ({ error }) => <div className="banner bad">{(error as Error).message}</div>,
})

function GameReview() {
  const rip = Route.useLoaderData()
  const router = useRouter()
  const ps2 = rip.disc.platform === 'ps2'
  // A checked match names the game; before that, the only disc of the same length is a good guess
  const suggested = rip.match ?? (rip.sameSize.length === 1 ? rip.sameSize[0].name : '')
  // CD games are kept by redump as raw BIN/CUE images: only their length can be compared with an ISO
  const cdOnly = rip.sameSize.length > 0 && rip.sameSize.every((e) => e.media === 'cd')
  const alikeNames = rip.sameSize.map((e) => e.name)
  const [name, setName] = useState(suggested)
  const [edited, setEdited] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    if (!edited && suggested) setName(suggested)
  }, [suggested, edited])

  const nameKey = useDebounced(name)
  const target = useAsync(() => checkGameTarget({ data: { id: rip.id, name: nameKey } }), `${rip.id}:${nameKey}`)

  const run = async (what: string, fn: () => Promise<unknown>, after?: () => Promise<void>) => {
    setError('')
    setBusy(what)
    try {
      await fn()
      await (after ? after() : router.invalidate())
    } catch (e) {
      setError(errorText(e))
    }
    setBusy('')
  }

  const check = () => run('check', () => checkGameRip({ data: { id: rip.id } }))
  const save = () => run('save', () => saveGame({ data: { id: rip.id, name } }), () => router.navigate({ to: '/' }))
  const reject = () => {
    if (!confirm('Move this rip to Rejected? Nothing is deleted yet.')) return
    void run('reject', () => rejectRip({ data: { kind: 'video', id: rip.id } }), () => router.navigate({ to: '/' }))
  }

  const region = regionOfSerial(rip.disc.serial)
  const t = target.data

  return (
    <>
      <h1>{rip.name}</h1>
      <p className="muted">
        {ps2 ? 'PlayStation 2' : 'PlayStation'} disc · {rip.disc.serial ?? 'no serial'}
        {region && ` · ${region}`}
        {rip.disc.videoMode && ` · ${rip.disc.videoMode}`}
        {rip.disc.version && ` · version ${rip.disc.version}`} · {formatSize(rip.size)}
      </p>
      <p className="muted paths" style={{ marginTop: 0 }}>
        {rip.iso} · volume {rip.disc.volumeId || '—'} · disc label {rip.label || '—'} · boot {rip.disc.boot}
      </p>

      {!ps2 && (
        <div className="banner warn">
          This is a PlayStation (PS1) disc. ARM copies CDs like this one sector by sector as data, which drops the XA audio and video sectors and any CD
          audio tracks, so this image won't play properly. PS1 discs need a raw BIN/CUE rip, which isn't supported yet. Reject it.
        </div>
      )}

      {rip.history.length > 0 && (
        <div className="banner warn">
          <strong>This disc was saved before:</strong>
          <ul>
            {rip.history.map((h) => (
              <li key={h.id}>
                {h.title} on {h.saved_at.slice(0, 10)} ({h.nas_path})
              </li>
            ))}
          </ul>
        </div>
      )}

      {ps2 && (
        <section className="panel stack">
          <h3 style={{ margin: 0 }}>Check the copy against redump.org</h3>
          <p className="muted" style={{ margin: 0 }}>
            redump.org lists the exact size and checksum of verified copies of every PlayStation 2 disc. A rip that matches is a perfect copy, and gets the
            disc's name.{!cdOnly && ' Checking reads the whole image, which takes a minute or two.'}
          </p>
          {rip.listError && <div className="banner bad">{rip.listError} You can still save the game under a name you type.</div>}
          {rip.match && (
            <div className="banner ok">
              <strong>Perfect copy.</strong> Matches redump's <strong>{rip.match}</strong>.
            </div>
          )}
          {cdOnly && !rip.match && (
            <p style={{ margin: 0 }}>
              Same length as redump's {alikeNames.length === 1 ? <strong>{alikeNames[0]}</strong> : `${alikeNames.length} discs: ${alikeNames.join('; ')}`}, which came on
              CD. redump keeps CD games as raw BIN/CUE images, which hold more than the data ARM copies, so this ISO's checksum can't be compared with
              redump's. The same number of sectors is a strong sign it's that disc, and ARM's copy only finishes if every sector read cleanly.
            </p>
          )}
          {!cdOnly && rip.sha1 && !rip.match && rip.list && (
            <div className="banner warn">
              No disc in redump's list has this checksum.{' '}
              {rip.sameSize.length
                ? 'One has the same size, so this is probably that game with read errors: clean the disc and rip it again.'
                : "None has this size either: the disc may be missing from redump's list, or the copy is incomplete."}
            </div>
          )}
          {!cdOnly && !rip.sha1 && rip.sameSize.length > 0 && (
            <p style={{ margin: 0 }}>
              Same size as redump's {alikeNames.length === 1 ? <strong>{alikeNames[0]}</strong> : `${alikeNames.length} discs: ${alikeNames.join('; ')}`}. Check to be
              sure it's a perfect copy.
            </p>
          )}
          {!rip.sha1 && rip.list && rip.sameSize.length === 0 && (
            <p className="muted" style={{ margin: 0 }}>
              No disc in redump's list has this size. Check anyway, or look the serial up on redump.org.
            </p>
          )}
          <div className="row">
            {!cdOnly && (
              <button className={rip.sha1 ? '' : 'primary'} disabled={!!busy || rip.busy || !!rip.listError} onClick={check}>
                {rip.busy ? 'Checking…' : rip.sha1 ? 'Check again' : 'Check against redump'}
              </button>
            )}
            {rip.disc.serial && (
              <a href={redumpSearchUrl(rip.disc.serial)} target="_blank" rel="noreferrer">
                Look up {rip.disc.serial} on redump.org ↗
              </a>
            )}
            {rip.list && <span className="muted">List of {rip.list.count.toLocaleString()} discs from {rip.list.version.slice(0, 10)}</span>}
          </div>
          {rip.sha1 && <span className="muted paths">SHA-1 {rip.sha1}</span>}
        </section>
      )}

      <section className="panel stack">
        <h3 style={{ margin: 0 }}>Save to the games library</h3>
        <label className="stack" style={{ gap: 4 }}>
          <span>Name</span>
          <input
            value={name}
            disabled={!ps2}
            placeholder="e.g. Shadow of the Colossus (USA)"
            onChange={(e) => {
              setName(e.target.value)
              setEdited(true)
            }}
          />
        </label>
        <p className="muted" style={{ margin: 0 }}>
          redump's naming, Title (Region), is what emulators, RetroArch and RomM recognise best.
        </p>
        {t?.rel && (
          <span className="paths">
            {rip.gamesDir}/{t.rel}
          </span>
        )}
        {t?.error && name.trim() && <div className="error">{t.error}</div>}
        {t?.exists && <div className="banner bad">A game with this name is already in the library.</div>}
        {t?.problems.map((p) => (
          <div key={p} className="banner bad">
            {p}
          </div>
        ))}
        {ps2 && !cdOnly && rip.sha1 && !rip.match && rip.list && <div className="banner warn">This copy didn't match redump. You can save it anyway, but it may not play properly.</div>}
        {error && <div className="error">{error}</div>}
        <div className="row">
          <button className="primary" disabled={!ps2 || !!busy || rip.busy || !t?.rel || t.exists || (t?.problems.length ?? 0) > 0} onClick={save}>
            {busy === 'save' ? 'Saving…' : 'Save game'}
          </button>
          <span className="spacer" style={{ flex: 1 }} />
          <button className="danger" disabled={!!busy || rip.busy} onClick={reject}>
            Reject
          </button>
          <button disabled={!!busy} onClick={() => router.navigate({ to: '/' })}>
            Skip for now
          </button>
        </div>
      </section>
    </>
  )
}
