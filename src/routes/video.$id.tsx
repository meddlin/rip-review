import { useMemo, useState } from 'react'
import { createFileRoute, useRouter } from '@tanstack/react-router'
import { errorText, useAsync, useDebounced } from '~/lib/hooks'
import { EXTRA_FOLDERS, formatLength, formatSize, type ExtraFolder, type VideoRole } from '~/lib/media'
import type { PlanFile } from '~/lib/plan'
import { checkVideoTarget, getVideoRip, previewVideoSave, rejectRip, saveVideo, tmdbEpisodes, tmdbSearch } from '~/server/fns'

export const Route = createFileRoute('/video/$id')({
  loader: ({ params }) => getVideoRip({ data: { id: params.id } }),
  component: VideoReview,
  errorComponent: ({ error }) => <div className="banner bad">{(error as Error).message}</div>,
})

type Row = PlanFile & { size: number; modified: number; length: number | null }
type Tmdb = Awaited<ReturnType<typeof tmdbSearch>>[number]

const ROLE_OPTIONS: Record<'movie' | 'tv', { value: VideoRole; label: string }[]> = {
  movie: [
    { value: 'main', label: 'Main feature' },
    { value: 'extra', label: 'Bonus feature' },
    { value: 'ignore', label: 'Not wanted' },
  ],
  tv: [
    { value: 'episode', label: 'Episode' },
    { value: 'extra', label: 'Bonus feature' },
    { value: 'playall', label: '"Play all" (not wanted)' },
    { value: 'ignore', label: 'Not wanted' },
  ],
}

function initialRows(rip: Awaited<ReturnType<typeof getVideoRip>>, type: 'movie' | 'tv'): Row[] {
  let order = 0
  return rip.files.map((f, i) => {
    const role = rip.guessed[type][i]
    return { rel: f.rel, size: f.size, modified: f.modified, length: f.length, role, extraFolder: 'extras', order: role === 'episode' ? order++ : 0 }
  })
}

function VideoReview() {
  const rip = Route.useLoaderData()
  const { session } = Route.useRouteContext()
  const router = useRouter()

  const [type, setType] = useState<'movie' | 'tv'>(rip.type)
  const [title, setTitle] = useState(rip.title)
  const [year, setYear] = useState(rip.year)
  const [tmdbId, setTmdbId] = useState<string | null>(null)
  const [poster, setPoster] = useState<string | null>(null)
  const [includeTmdbId, setIncludeTmdbId] = useState(true)
  const [versionLabel, setVersionLabel] = useState('')
  const [keepSeparate, setKeepSeparate] = useState(false)
  const [rows, setRows] = useState<Row[]>(() => initialRows(rip, rip.type))
  const [season, setSeason] = useState(1)
  const [firstEpisode, setFirstEpisode] = useState<number | null>(null) // null = follow the NAS
  const [useEpisodeNames, setUseEpisodeNames] = useState(true)
  const [query, setQuery] = useState(rip.title || rip.label.replace(/_/g, ' '))
  const [results, setResults] = useState<Tmdb[] | null>(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')

  const changeType = (t: 'movie' | 'tv') => {
    setType(t)
    setRows(initialRows(rip, t))
    setTmdbId(null)
    setResults(null)
  }

  // Duplicates, and where a TV show already is on the NAS
  const targetKey = useDebounced(JSON.stringify({ type, title, year, tmdbId, season }))
  const target = useAsync(
    () => checkVideoTarget({ data: { type, title, year, tmdbId, label: rip.label, season } }),
    targetKey,
  )
  const nextEp = target.data?.nextEpisode ?? 1
  const first = firstEpisode ?? nextEp

  // Episode names from TMDb
  const episodes = useAsync(
    () => (type === 'tv' && tmdbId && session.config.tmdbConfigured ? tmdbEpisodes({ data: { tvId: tmdbId, season } }) : Promise.resolve([])),
    `${type}:${tmdbId}:${season}`,
  )
  const episodeNames = useMemo(() => {
    const m: Record<number, string> = {}
    if (useEpisodeNames) for (const e of episodes.data ?? []) m[e.number] = e.name
    return m
  }, [episodes.data, useEpisodeNames])

  const input = {
    id: rip.id,
    label: rip.label,
    type,
    title,
    year,
    tmdbId,
    includeTmdbId,
    versionLabel,
    season,
    firstEpisode: first,
    episodeNames,
    files: rows.map(({ rel, role, extraFolder, order }) => ({ rel, role, extraFolder, order })),
  }
  const previewKey = useDebounced(JSON.stringify(input), 300)
  const preview = useAsync(() => previewVideoSave({ data: JSON.parse(previewKey) }), previewKey)

  const episodeRows = rows.filter((r) => r.role === 'episode').sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
  const setRow = (rel: string, patch: Partial<Row>) =>
    setRows((rs) => {
      const next = rs.map((r) => (r.rel === rel ? { ...r, ...patch } : r))
      // keep episode order compact: new episodes go last
      if (patch.role === 'episode') {
        const max = Math.max(-1, ...next.filter((r) => r.role === 'episode' && r.rel !== rel).map((r) => r.order ?? 0))
        return next.map((r) => (r.rel === rel ? { ...r, order: max + 1 } : r))
      }
      return next
    })
  const move = (rel: string, dir: -1 | 1) => {
    const idx = episodeRows.findIndex((r) => r.rel === rel)
    const other = episodeRows[idx + dir]
    if (!other) return
    const a = episodeRows[idx].order ?? 0
    const b = other.order ?? 0
    setRows((rs) => rs.map((r) => (r.rel === rel ? { ...r, order: b } : r.rel === other.rel ? { ...r, order: a } : r)))
  }

  const search = async () => {
    setError('')
    try {
      setResults(await tmdbSearch({ data: { type, query, year: '' } }))
    } catch (e) {
      setError(errorText(e))
    }
  }

  const save = async () => {
    setBusy('save')
    setError('')
    try {
      await saveVideo({ data: input })
      await router.navigate({ to: '/' })
    } catch (e) {
      setError(errorText(e))
      setBusy('')
    }
  }

  const reject = async () => {
    if (!confirm('Move this whole rip to Rejected? Nothing is deleted yet.')) return
    setBusy('reject')
    try {
      await rejectRip({ data: { kind: 'video', id: rip.id } })
      await router.navigate({ to: '/' })
    } catch (e) {
      setError(errorText(e))
      setBusy('')
    }
  }

  const plan = preview.data?.plan
  const dupes = target.data?.duplicates ?? []
  const history = target.data?.history ?? []
  // A movie that looks like one already on the NAS needs an explicit choice before saving
  const dupeUnresolved = type === 'movie' && dupes.length > 0 && !versionLabel.trim() && !keepSeparate
  const canSave = !!plan && !plan.errors.length && !preview.data?.conflicts.length && !preview.data?.problems.length && !busy && !dupeUnresolved

  return (
    <>
      <h1>{rip.name}</h1>
      <p className="muted">
        {rip.kind === 'unidentified' ? 'ARM could not identify this disc.' : `ARM filed this as ${rip.kind}.`} Disc label: {rip.label || 'unknown'}
        {rip.imdbId && ` · IMDb ${rip.imdbId}`}
      </p>

      {(dupes.length > 0 || history.length > 0) && (
        <div className="banner warn">
          <strong>This may already be on the NAS.</strong>
          <ul>
            {dupes.map((d) => (
              <li key={d.name}>
                movies/{d.name} ({d.files.join(', ') || 'no video files'})
              </li>
            ))}
            {history.map((h) => (
              <li key={h.id}>
                This disc was saved before as {h.title} {h.year && `(${h.year})`} on {h.saved_at.slice(0, 10)}
              </li>
            ))}
          </ul>
          {type === 'movie'
            ? `Reject this rip if it's the same disc. To keep both, give it a version label (e.g. "4K" or "Director's Cut"): it's saved next to the existing copy and Jellyfin shows both versions.`
            : `Reject this rip if you've already saved this disc. Otherwise check the season and episode numbers below; nothing on the NAS is overwritten.`}
          {type === 'movie' && dupes.length > 0 && (
            <label className="inline" style={{ marginTop: '0.4rem' }}>
              <input type="checkbox" checked={keepSeparate} onChange={(e) => setKeepSeparate(e.target.checked)} />
              It's a different movie with the same title: save it as a separate movie
            </label>
          )}
        </div>
      )}

      <div className="two-col">
        <section className="panel stack">
          <div className="row">
            <label className="inline">
              <input type="radio" checked={type === 'movie'} onChange={() => changeType('movie')} /> Movie
            </label>
            <label className="inline">
              <input type="radio" checked={type === 'tv'} onChange={() => changeType('tv')} /> TV show
            </label>
          </div>
          <div className="row">
            {poster && <img className="poster" src={poster} alt="" />}
            <div className="stack" style={{ flex: 1 }}>
              <label>
                Title
                <input value={title} onChange={(e) => setTitle(e.target.value)} />
              </label>
              <div className="row">
                <label>
                  Year
                  <input value={year} onChange={(e) => setYear(e.target.value)} size={6} />
                </label>
                {type === 'movie' && (
                  <label>
                    Version label (optional)
                    <input value={versionLabel} onChange={(e) => setVersionLabel(e.target.value)} placeholder="4K, Director's Cut" />
                  </label>
                )}
              </div>
              <label className="inline">
                <input type="checkbox" checked={includeTmdbId} onChange={(e) => setIncludeTmdbId(e.target.checked)} />
                Add [tmdbid-…] to the folder name {tmdbId ? `(${tmdbId})` : '(pick a TMDb match)'}
              </label>
            </div>
          </div>
          {type === 'tv' && (
            <div className="row">
              <label>
                Season
                <input type="number" min={0} value={season} onChange={(e) => setSeason(Number(e.target.value))} style={{ width: 80 }} />
              </label>
              <label>
                First episode on this disc
                <input type="number" min={1} value={first} onChange={(e) => setFirstEpisode(Number(e.target.value))} style={{ width: 100 }} />
              </label>
              {nextEp > 1 && firstEpisode === null && <span className="muted">Season {season} has episodes up to E{nextEp - 1} on the NAS.</span>}
              {tmdbId && (
                <label className="inline">
                  <input type="checkbox" checked={useEpisodeNames} onChange={(e) => setUseEpisodeNames(e.target.checked)} />
                  Episode names from TMDb
                </label>
              )}
            </div>
          )}
        </section>

        <section className="panel stack">
          <h3 style={{ margin: 0 }}>Look up on TMDb</h3>
          {!session.config.tmdbConfigured ? (
            <p className="muted">Add a TMDb API key to the vault to search titles and get episode names.</p>
          ) : (
            <>
              <form
                className="row"
                onSubmit={(e) => {
                  e.preventDefault()
                  void search()
                }}
              >
                <input value={query} onChange={(e) => setQuery(e.target.value)} style={{ flex: 1 }} />
                <button type="submit">Search</button>
              </form>
              <div className="pick-list">
                {results?.length === 0 && <p className="muted">No results.</p>}
                {results?.map((r) => (
                  <button
                    key={r.id}
                    className={`pick ${tmdbId === r.id ? 'selected' : ''}`}
                    onClick={() => {
                      setTitle(r.title)
                      setYear(r.year)
                      setTmdbId(r.id)
                      setPoster(r.poster)
                    }}
                  >
                    {r.poster ? <img className="poster" src={r.poster} alt="" /> : <div className="poster" />}
                    <div className="stack" style={{ gap: 2 }}>
                      <strong>
                        {r.title} {r.year && `(${r.year})`}
                      </strong>
                      <span className="muted">{r.overview.slice(0, 160)}</span>
                    </div>
                  </button>
                ))}
              </div>
            </>
          )}
        </section>
      </div>

      <section className="panel">
        <h3 style={{ marginTop: 0 }}>Titles on the disc</h3>
        <table>
          <thead>
            <tr>
              <th>Preview</th>
              <th>File</th>
              <th>Length</th>
              <th>Size</th>
              <th>What is it?</th>
              {type === 'tv' && <th>Episode</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const epIndex = episodeRows.findIndex((e) => e.rel === r.rel)
              return (
                <tr key={r.rel}>
                  <td>
                    <div className="thumbs">
                      {[0.1, 0.5, 0.9].map((p) => (
                        <img key={p} loading="lazy" alt="" src={`/api/thumb?id=${encodeURIComponent(rip.id)}&f=${encodeURIComponent(r.rel)}&p=${p}&v=${r.modified}`} />
                      ))}
                    </div>
                  </td>
                  <td>{r.rel}</td>
                  <td className="num">{formatLength(r.length)}</td>
                  <td className="num">{formatSize(r.size)}</td>
                  <td>
                    <div className="stack" style={{ gap: 4 }}>
                      <select value={r.role} onChange={(e) => setRow(r.rel, { role: e.target.value as VideoRole })}>
                        {ROLE_OPTIONS[type].map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                      {r.role === 'extra' && (
                        <select value={r.extraFolder} onChange={(e) => setRow(r.rel, { extraFolder: e.target.value as ExtraFolder })}>
                          {EXTRA_FOLDERS.map((f) => (
                            <option key={f} value={f}>
                              {f}/
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  </td>
                  {type === 'tv' && (
                    <td className="num">
                      {r.role === 'episode' && (
                        <div className="row">
                          <span>
                            S{String(season).padStart(2, '0')}E{String(first + epIndex).padStart(2, '0')}
                          </span>
                          <button className="small" disabled={epIndex === 0} onClick={() => move(r.rel, -1)} title="Earlier episode">
                            ↑
                          </button>
                          <button className="small" disabled={epIndex === episodeRows.length - 1} onClick={() => move(r.rel, 1)} title="Later episode">
                            ↓
                          </button>
                          {episodeNames[first + epIndex] && <span className="muted">{episodeNames[first + epIndex]}</span>}
                        </div>
                      )}
                    </td>
                  )}
                </tr>
              )
            })}
          </tbody>
        </table>
        {type === 'tv' && <p className="muted">Check the order against the episode list: disc order is usually, but not always, episode order.</p>}
      </section>

      <section className="panel stack">
        <h3 style={{ margin: 0 }}>Will be saved as</h3>
        {preview.error && <div className="error">{preview.error}</div>}
        {plan && (
          <>
            {plan.errors.map((e) => (
              <div key={e} className="error">
                {e}
              </div>
            ))}
            {preview.data!.problems.map((p) => (
              <div key={p} className="banner bad">
                {p}
              </div>
            ))}
            {preview.data!.conflicts.length > 0 && (
              <div className="banner bad">
                Already on the NAS (nothing will be overwritten): {preview.data!.conflicts.join(', ')}
              </div>
            )}
            <div className="paths">
              {plan.moves.map((m) => `${m.rel}  →  ${type === 'movie' ? 'movies' : 'tv'}/${m.dest}`).join('\n')}
              {plan.reject.length > 0 && `\n\nMoved to Rejected: ${plan.reject.join(', ')}`}
            </div>
          </>
        )}
        {error && <div className="error">{error}</div>}
        {dupeUnresolved && <div className="muted">This looks like a movie you already have: reject it, add a version label, or confirm it's a different movie (above).</div>}
        <div className="row">
          <button className="primary" disabled={!canSave} onClick={save}>
            {busy === 'save' ? 'Saving…' : 'Save to NAS'}
          </button>
          <button className="danger" disabled={!!busy} onClick={reject}>
            Reject rip
          </button>
          <button disabled={!!busy} onClick={() => router.navigate({ to: '/' })}>
            Skip for now
          </button>
        </div>
      </section>
    </>
  )
}
