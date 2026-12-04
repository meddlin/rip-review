import { useEffect, useState } from 'react'
import { createFileRoute, useRouter } from '@tanstack/react-router'
import { errorText } from '~/lib/hooks'
import { formatLength, trackFit } from '~/lib/media'
import { getAlbumRip, importAlbum, mbRelease, mbSearch, rejectRip } from '~/server/fns'
import { ExternalLink } from './__root'

export const Route = createFileRoute('/music/$id')({
  loader: ({ params }) => getAlbumRip({ data: { id: params.id } }),
  component: AlbumReview,
  errorComponent: ({ error }) => <div className="banner bad">{(error as Error).message}</div>,
})

type Release = Awaited<ReturnType<typeof mbSearch>>[number]
type Detail = Awaited<ReturnType<typeof mbRelease>>

const cover = (id: string) => `https://coverartarchive.org/release/${id}/front-250`

function AlbumReview() {
  const rip = Route.useLoaderData()
  const { session } = Route.useRouteContext()
  const router = useRouter()
  const folderParts = rip.rel.split('/')
  const [artist, setArtist] = useState(rip.artist || folderParts[0] || '')
  const [album, setAlbum] = useState(rip.album || folderParts[folderParts.length - 1] || '')
  const [results, setResults] = useState<Release[] | null>(null)
  const [detail, setDetail] = useState<Detail | null>(null)
  const [pasted, setPasted] = useState('')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')

  const ripLengths = rip.tracks.map((t) => t.length ?? 0)

  const search = async () => {
    setError('')
    setBusy('search')
    try {
      setResults(await mbSearch({ data: { artist, album, tracks: rip.tracks.length } }))
    } catch (e) {
      setError(errorText(e))
    }
    setBusy('')
  }
  const select = async (idOrUrl: string) => {
    setError('')
    setBusy('release')
    try {
      setDetail(await mbRelease({ data: { idOrUrl } }))
    } catch (e) {
      setError(errorText(e))
    }
    setBusy('')
  }

  // First visit: search automatically, and use the release Picard/abcde wrote into the tags if any
  useEffect(() => {
    if (rip.mbAlbumId) void select(rip.mbAlbumId)
    void search()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rip.id, rip.mbAlbumId])

  const doImport = async (mbid: string | null) => {
    setBusy('import')
    setError('')
    try {
      await importAlbum({ data: { id: rip.id, mbid, title: detail && mbid ? `${detail.release.artist} - ${detail.release.title}` : `${artist} - ${album}`, year: detail?.release.date.slice(0, 4) ?? rip.year } })
      await router.navigate({ to: '/' })
    } catch (e) {
      setError(errorText(e))
      setBusy('')
    }
  }

  const reject = async () => {
    if (!confirm('Move this album to Rejected? Nothing is deleted yet.')) return
    try {
      await rejectRip({ data: { kind: 'album', id: rip.id } })
      await router.navigate({ to: '/' })
    } catch (e) {
      setError(errorText(e))
    }
  }

  const rel = detail?.release
  const relTracks = rel?.tracks ?? []
  const fit = rel ? trackFit(ripLengths, relTracks.map((t) => t.length)) : null

  return (
    <>
      <h1>{rip.rel}</h1>
      <p className="muted">
        {rip.tracks.length} tracks · tags from the rip: {rip.artist || '?'} – {rip.album || '?'} {rip.year && `(${rip.year})`}
        {rip.mbAlbumId && ' · has a MusicBrainz release ID in its tags'}
      </p>

      <div className="two-col">
        <section className="panel stack">
          <h3 style={{ margin: 0 }}>Find the release on MusicBrainz</h3>
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault()
              void search()
            }}
          >
            <input placeholder="Artist" value={artist} onChange={(e) => setArtist(e.target.value)} style={{ flex: 1 }} />
            <input placeholder="Album" value={album} onChange={(e) => setAlbum(e.target.value)} style={{ flex: 1 }} />
            <button type="submit" disabled={busy === 'search'}>
              Search
            </button>
          </form>
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault()
              void select(pasted)
            }}
          >
            <input placeholder="…or paste a musicbrainz.org release URL" value={pasted} onChange={(e) => setPasted(e.target.value)} style={{ flex: 1 }} />
            <button type="submit">Use</button>
          </form>
          <p className="muted" style={{ margin: 0 }}>
            Tip: compare the barcode and catalog number with the CD case to pick the exact edition.
          </p>
          <div className="pick-list">
            {busy === 'search' && <p className="muted">Searching…</p>}
            {results?.length === 0 && <p className="muted">No releases found. Try fewer words, or search on musicbrainz.org and paste the URL.</p>}
            {results?.map((r) => (
              <button key={r.id} className={`pick ${rel?.id === r.id ? 'selected' : ''}`} onClick={() => select(r.id)}>
                <img className="cover" src={cover(r.id)} alt="" loading="lazy" onError={(e) => (e.currentTarget.style.visibility = 'hidden')} />
                <div className="stack" style={{ gap: 2 }}>
                  <strong>
                    {r.artist} – {r.title}
                  </strong>
                  <span className="muted">
                    {[r.date, r.country, r.formats, r.label, r.catno].filter(Boolean).join(' · ')}
                  </span>
                  <span className="row">
                    <span className={`badge ${r.trackCount === rip.tracks.length ? 'ok' : 'warn'}`}>{r.trackCount} tracks</span>
                    {r.barcode && <span className="muted">barcode {r.barcode}</span>}
                  </span>
                </div>
              </button>
            ))}
          </div>
        </section>

        <section className="panel stack">
          <h3 style={{ margin: 0 }}>Rip vs. selected release</h3>
          {busy === 'release' && <p className="muted">Loading release…</p>}
          {!rel && busy !== 'release' && <p className="muted">Pick a release on the left.</p>}
          {rel && (
            <>
              <div className="row">
                <img className="cover" src={cover(rel.id)} alt="" onError={(e) => (e.currentTarget.style.visibility = 'hidden')} />
                <div className="stack" style={{ gap: 2 }}>
                  <strong>
                    {rel.artist} – {rel.title}
                  </strong>
                  <span className="muted">{[rel.date, rel.country, rel.formats, rel.label, rel.catno, rel.barcode && `barcode ${rel.barcode}`].filter(Boolean).join(' · ')}</span>
                  <a href={`https://musicbrainz.org/release/${rel.id}`} target="_blank" rel="noreferrer">
                    View on MusicBrainz ↗
                  </a>
                </div>
              </div>
              {detail!.inLibrary.length > 0 && <div className="banner warn">This release is already in your music library ({detail!.inLibrary[0].path}).</div>}
              {fit && !fit.countMatches && (
                <div className="banner warn">
                  The rip has {rip.tracks.length} tracks but this release has {relTracks.length}. Pick a release with the same number of tracks.
                </div>
              )}
              {fit?.avgDiff !== null && fit && fit.avgDiff > 5 && <div className="banner warn">Track lengths differ by {Math.round(fit.avgDiff)}s on average: probably a different edition.</div>}
            </>
          )}
          <table>
            <thead>
              <tr>
                <th>#</th>
                <th>Rip</th>
                <th>Length</th>
                {rel && <th>Release</th>}
                {rel && <th>Length</th>}
              </tr>
            </thead>
            <tbody>
              {rip.tracks.map((t, i) => {
                const r = relTracks[i]
                const off = r && r.length !== null && t.length !== null && Math.abs(r.length - t.length) > 5
                return (
                  <tr key={t.file} className={off ? 'diff' : ''}>
                    <td className="num">{i + 1}</td>
                    <td>{t.title}</td>
                    <td className="num">{formatLength(t.length)}</td>
                    {rel && <td>{r?.title ?? '—'}</td>}
                    {rel && <td className="num">{formatLength(r?.length)}</td>}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </section>
      </div>

      <section className="panel stack">
        {error && <div className="error">{error}</div>}
        <div className="row">
          <button className="primary" disabled={!rel || !!busy || (detail?.inLibrary.length ?? 0) > 0} onClick={() => doImport(rel!.id)}>
            {busy === 'import' ? 'Importing…' : 'Import with this release'}
          </button>
          <button disabled={!!busy} onClick={() => confirm('Import with the tags from the rip, without MusicBrainz?') && doImport(null)}>
            Use the rip's own tags
          </button>
          {session.config.picardPort > 0 && (
            <>
              <ExternalLink port={session.config.picardPort} label="Open in Picard" />
              <button onClick={() => router.invalidate()} title="After saving in Picard, read the tags again">
                Re-read tags
              </button>
            </>
          )}
          <span className="spacer" style={{ flex: 1 }} />
          <button className="danger" disabled={!!busy} onClick={reject}>
            Reject album
          </button>
          <button disabled={!!busy} onClick={() => router.navigate({ to: '/' })}>
            Skip for now
          </button>
        </div>
        <p className="muted" style={{ margin: 0 }}>
          Importing tags the files, fetches cover art and a genre, files the FLACs in the music library and makes the MP3 copy for Navidrome.
          {session.config.picardPort > 0 && ' For a hard album, open it in Picard (folder: /storage), match and save there, then press Re-read tags.'}
        </p>
      </section>
    </>
  )
}
