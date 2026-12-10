import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { createFileRoute, useRouter } from '@tanstack/react-router'
import { errorText, useAsync, useDebounced } from '~/lib/hooks'
import { EXTRA_FOLDERS, formatClock, formatLength, formatSize, type ExtraFolder, type VideoRole } from '~/lib/media'
import { isConfident, type DiscMatch } from '~/lib/discdb'
import type { PlanFile } from '~/lib/plan'
import { VideoPlayer } from '~/components/VideoPlayer'
import { checkVideoTarget, discdbLookup, getVideoRip, previewVideoSave, rejectRip, saveVideo, tmdbEpisodes, tmdbSearch } from '~/server/fns'
import { ExternalLink } from './__root'

export const Route = createFileRoute('/video/$id')({
  loader: ({ params }) => getVideoRip({ data: { id: params.id } }),
  component: VideoReview,
  errorComponent: ({ error }) => <div className="banner bad">{(error as Error).message}</div>,
})

type Row = PlanFile & { size: number; modified: number; length: number | null; name: string; note?: string }
type Tmdb = Awaited<ReturnType<typeof tmdbSearch>>[number]
type Track = { index: number; label: string }

/** Roles whose file is saved, so its audio tracks can be chosen. */
const SAVED_ROLES: VideoRole[] = ['main', 'extra', 'episode']

/** "Audio: all 12 tracks" / "Audio: only track 12" / "Audio: 3 of 12 tracks" for the row's button. */
function audioSummary(audio: number[] | undefined, count: number | null) {
  if (!audio) return count === null ? 'Audio: all tracks' : count === 1 ? 'Audio: 1 track' : `Audio: all ${count} tracks`
  if (audio.length === 0) return 'Audio: none'
  if (audio.length === 1) return `Audio: only track ${audio[0] + 1}`
  return `Audio: ${audio.length}${count === null ? '' : ` of ${count}`} tracks`
}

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

/** Where in each title the preview frames are taken from (fraction of its length). */
const FRAMES = [0.1, 0.5, 0.9]

function thumbUrl(id: string, r: { rel: string; modified: number }, p: number, large = false) {
  return `/api/thumb?id=${encodeURIComponent(id)}&f=${encodeURIComponent(r.rel)}&p=${p}&v=${r.modified}${large ? '&size=large' : ''}`
}

/** A full-size look at one title's preview frames; ← / → step between them, Esc or a click closes. */
function FrameViewer({ id, row, start, onClose, onPlay }: { id: string; row: Row; start: number; onClose: () => void; onPlay: (at: number) => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const [i, setI] = useState(start)
  const step = (d: number) => setI((n) => (n + d + FRAMES.length) % FRAMES.length)

  // No close() on cleanup: its async 'close' event would fire onClose. Unmounting removes the dialog anyway.
  useEffect(() => {
    if (!ref.current!.open) ref.current!.showModal()
  }, [])

  return (
    <dialog
      ref={ref}
      className="frame-viewer"
      onClose={onClose}
      onClick={onClose}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft') step(-1)
        else if (e.key === 'ArrowRight') step(1)
      }}
    >
      <img
        alt={`${row.rel}, frame ${i + 1} of ${FRAMES.length}`}
        src={thumbUrl(id, row, FRAMES[i], true)}
        style={{ backgroundImage: `url("${thumbUrl(id, row, FRAMES[i])}")` }}
      />
      <div className="row" onClick={(e) => e.stopPropagation()}>
        <button className="small" onClick={() => step(-1)} aria-label="Previous frame">←</button>
        <span className="muted">
          {row.rel} · {Math.round(FRAMES[i] * 100)}% in{row.length ? ` (${formatLength(row.length * FRAMES[i])})` : ''} · {i + 1}/{FRAMES.length}
        </span>
        <button className="small" onClick={() => step(1)} aria-label="Next frame">→</button>
        <span className="spacer" />
        <button className="small" onClick={() => onPlay((row.length ?? 0) * FRAMES[i])}>▶ Play from here</button>
        <button className="small" onClick={onClose}>Close</button>
      </div>
    </dialog>
  )
}

function initialRows(rip: Awaited<ReturnType<typeof getVideoRip>>, type: 'movie' | 'tv'): Row[] {
  let order = 0
  return rip.files.map((f, i) => {
    const role = rip.guessed[type][i]
    return { rel: f.rel, size: f.size, modified: f.modified, length: f.length, role, extraFolder: 'extras', order: role === 'episode' ? order++ : 0, name: '' }
  })
}

function VideoReview() {
  const rip = Route.useLoaderData()
  const { session } = Route.useRouteContext()
  const router = useRouter()
  const fromLibrary = rip.origin === 'library'
  const done = () => (fromLibrary ? router.navigate({ to: '/library', search: { tab: 'movies', q: '' } }) : router.navigate({ to: '/' }))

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
  const [zoom, setZoom] = useState<{ rel: string; frame: number } | null>(null)
  const [watch, setWatch] = useState<{ rel: string; start: number; audio?: number } | null>(null)
  const [audioFor, setAudioFor] = useState<string | null>(null) // the title whose audio tracks are listed
  const [tracks, setTracks] = useState<Record<string, Track[] | 'error'>>({})

  // A title's audio tracks, read when its list is first opened
  const loadTracks = (rel: string) => {
    setTracks(({ [rel]: _, ...rest }) => rest)
    fetch(`/api/preview?id=${encodeURIComponent(rip.id)}&f=${encodeURIComponent(rel)}&info`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j: { audio: Track[] }) => setTracks((t) => ({ ...t, [rel]: j.audio })))
      .catch(() => setTracks((t) => ({ ...t, [rel]: 'error' })))
  }
  const toggleAudioList = (rel: string) => {
    setAudioFor((open) => (open === rel ? null : rel))
    if (!Array.isArray(tracks[rel])) loadTracks(rel)
  }

  const changeType = (t: 'movie' | 'tv') => {
    setType(t)
    setRows(initialRows(rip, t))
    setDiscApplied(null)
    autoApplied.current = false
    setTmdbId(null)
    setResults(null)
  }

  // Duplicates, and where a TV show already is on the NAS
  const targetKey = useDebounced(JSON.stringify({ type, title, year, tmdbId, season }))
  const target = useAsync(
    () => checkVideoTarget({ data: { type, title, year, tmdbId, label: rip.label, season, exclude: fromLibrary ? rip.name : null } }),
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

  // ---- TheDiscDB: names, types and episode numbers for each title ----
  const [discApplied, setDiscApplied] = useState<number | null>(null)
  const [discPick, setDiscPick] = useState(0)
  const autoApplied = useRef(false)
  const discKey = useDebounced(JSON.stringify({ type, title: title.trim(), year }), 600)
  const disc = useAsync(() => {
    const k = JSON.parse(discKey)
    if (!k.title) return Promise.resolve({ matches: [] as DiscMatch[] })
    return discdbLookup({ data: { ...k, files: rip.files.map((f) => ({ rel: f.rel, length: f.length })) } })
  }, discKey)
  const matches = disc.data?.matches ?? []

  const applyMatch = (i: number) => {
    const m = matches[i]
    if (!m) return
    const base = initialRows(rip, type)
    const by = new Map(m.suggestions.map((s) => [s.rel, s]))
    setRows(
      base.map((r) => {
        const s = by.get(r.rel)
        if (!s) return { ...r, note: 'Not found on this disc in TheDiscDB.' }
        return { ...r, role: s.role, extraFolder: s.extraFolder ?? r.extraFolder, name: s.role === 'main' ? '' : (s.name ?? ''), episode: s.episode, note: s.note }
      }),
    )
    if (m.season !== null) setSeason(m.season)
    const eps = m.suggestions.filter((x) => x.role === 'episode' && x.episode).map((x) => x.episode as number)
    if (eps.length) setFirstEpisode(Math.min(...eps))
    if (!tmdbId && m.tmdbId) setTmdbId(m.tmdbId)
    setDiscApplied(i)
    setDiscPick(i)
  }
  const clearMatch = () => {
    setRows(initialRows(rip, type))
    setDiscApplied(null)
  }
  // Fill in automatically once, when the best match is clearly right
  useEffect(() => {
    if (!autoApplied.current && matches[0] && isConfident(matches[0])) {
      autoApplied.current = true
      applyMatch(0)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [matches])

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
    files: rows.map(({ rel, role, extraFolder, order, name, episode, audio }) => ({ rel, role, extraFolder, order, name, episode, audio })),
  }
  const previewKey = useDebounced(JSON.stringify(input), 300)
  const preview = useAsync(() => previewVideoSave({ data: JSON.parse(previewKey) }), previewKey)

  const epKey = (r: Row) => r.episode ?? first + (r.order ?? 0)
  const episodeRows = rows.filter((r) => r.role === 'episode').sort((a, b) => epKey(a) - epKey(b))
  const episodeNumber = (r: Row) => r.episode ?? first + episodeRows.findIndex((e) => e.rel === r.rel)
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
  /** Tick or untick one audio track; every track ticked is the same as keeping the file as it is. */
  const setTrack = (r: Row, index: number, keep: boolean, count: number) => {
    const current = r.audio ?? Array.from({ length: count }, (_, i) => i)
    const next = keep ? [...new Set([...current, index])].sort((a, b) => a - b) : current.filter((i) => i !== index)
    setRow(r.rel, { audio: next.length === count ? undefined : next })
  }
  const move = (rel: string, dir: -1 | 1) => {
    const idx = episodeRows.findIndex((r) => r.rel === rel)
    const other = episodeRows[idx + dir]
    if (!other) return
    const me = episodeRows[idx]
    // swap both the explicit numbers (from TheDiscDB or typed) and the fallback order
    const [ea, eb] = [episodeNumber(me), episodeNumber(other)]
    const [oa, ob] = [me.order ?? 0, other.order ?? 0]
    setRows((rs) =>
      rs.map((r) => (r.rel === rel ? { ...r, order: ob, episode: me.episode !== undefined || other.episode !== undefined ? eb : undefined } : r.rel === other.rel ? { ...r, order: oa, episode: me.episode !== undefined || other.episode !== undefined ? ea : undefined } : r)),
    )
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
      await done()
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
      {fromLibrary ? (
        <p className="muted">
          Already in the library at movies/{rip.name}. Saving renames and sorts these files on the NAS (nothing is copied or overwritten); titles marked "Not wanted" move to Rejected.
        </p>
      ) : (
        <p className="muted">
          {rip.kind === 'unidentified' ? 'ARM could not identify this disc.' : `ARM filed this as ${rip.kind}.`} Disc label: {rip.label || 'unknown'}
          {rip.imdbId && ` · IMDb ${rip.imdbId}`}
        </p>
      )}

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
                <input
                  type="number"
                  min={1}
                  value={first}
                  onChange={(e) => {
                    setFirstEpisode(Number(e.target.value))
                    // renumber in the current order from the new first episode
                    setRows((rs) => {
                      const sorted = rs.filter((r) => r.role === 'episode').sort((a, b) => epKey(a) - epKey(b))
                      return rs.map((r) => (r.role === 'episode' ? { ...r, episode: undefined, order: sorted.findIndex((x) => x.rel === r.rel) } : r))
                    })
                  }}
                  style={{ width: 100 }}
                />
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
            <p className="muted">Set TMDB_API_KEY in .env to search titles and get episode names.</p>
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

      <section className="panel stack">
        <div className="row">
          <h3 style={{ margin: 0 }}>TheDiscDB</h3>
          <span className="muted">names, types and episode numbers for this disc's titles</span>
        </div>
        {!title.trim() && <p className="muted" style={{ margin: 0 }}>Set a title to look this disc up.</p>}
        {title.trim() && disc.loading && <p className="muted" style={{ margin: 0 }}>Looking up "{title}"…</p>}
        {disc.error && <div className="error">{disc.error}</div>}
        {title.trim() && !disc.loading && !disc.error && matches.length === 0 && (
          <p className="muted" style={{ margin: 0 }}>
            No matching disc on TheDiscDB (or not this edition). Type names below; you can also add the disc at{' '}
            <a href="https://thediscdb.com" target="_blank" rel="noreferrer">
              thediscdb.com
            </a>
            .
          </p>
        )}
        {matches.length > 0 && (
          <div className="row">
            <select value={discPick} onChange={(e) => setDiscPick(Number(e.target.value))} style={{ flex: 1, minWidth: 0 }}>
              {matches.map((m, i) => (
                <option key={i} value={i}>
                  {m.media} {m.year ? `(${m.year})` : ''} — {m.release} / {m.disc} [{m.format}]: {m.named} of {m.total} titles named
                </option>
              ))}
            </select>
            <button className="primary" onClick={() => applyMatch(discPick)} disabled={discApplied === discPick}>
              {discApplied === discPick ? 'Applied' : 'Apply'}
            </button>
            {discApplied !== null && <button onClick={clearMatch}>Clear</button>}
          </div>
        )}
        {discApplied !== null && matches[discApplied] && (
          <p className="muted" style={{ margin: 0 }}>
            Filled in from {matches[discApplied].release} / {matches[discApplied].disc}. Titles are matched by length and order on the disc; check anything marked below.
          </p>
        )}
      </section>

      <section className="panel">
        <h3 style={{ marginTop: 0 }}>Titles on the disc</h3>
        {session.config.discViewerPort > 0 && !fromLibrary && (
          <p className="muted">
            Not sure which file is which? Put the disc back in the drive and open the{' '}
            <ExternalLink port={session.config.discViewerPort} label="disc viewer" />: pick an item in the disc's menu, then find the file with the same length here
            (hover a length for the exact time).
          </p>
        )}
        <table>
          <thead>
            <tr>
              <th>Preview</th>
              <th>File</th>
              <th>Length</th>
              <th>Size</th>
              <th>What is it?</th>
              {type === 'tv' && <th>Episode</th>}
              <th>Name</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const epIndex = episodeRows.findIndex((e) => e.rel === r.rel)
              const epNo = r.role === 'episode' ? episodeNumber(r) : 0
              const saved = SAVED_ROLES.includes(r.role)
              const list = tracks[r.rel]
              return (
                <Fragment key={r.rel}>
                  <tr className={audioFor === r.rel && saved ? 'has-tracks' : undefined}>
                    <td>
                      <div className="thumbs">
                        {FRAMES.map((p, i) => (
                          <button key={p} type="button" title="Show larger" onClick={() => setZoom({ rel: r.rel, frame: i })}>
                            <img loading="lazy" alt={`${r.rel}, frame ${i + 1}`} src={thumbUrl(rip.id, r, p)} />
                          </button>
                        ))}
                        <button type="button" className="play" title="Watch this title" aria-label={`Watch ${r.rel}`} onClick={() => setWatch({ rel: r.rel, start: 0 })}>
                          ▶
                        </button>
                      </div>
                    </td>
                    <td>
                      {r.rel}
                      {r.note && <div className="muted" style={{ fontSize: '0.8rem', maxWidth: 260 }}>{r.note}</div>}
                    </td>
                    <td className="num" title={formatClock(r.length)}>
                      {formatLength(r.length)}
                    </td>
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
                        {saved && (
                          <button
                            type="button"
                            className={`small audio-toggle${r.audio ? ' trimmed' : ''}`}
                            aria-expanded={audioFor === r.rel}
                            title="Choose which audio tracks the saved file keeps"
                            onClick={() => toggleAudioList(r.rel)}
                          >
                            {audioSummary(r.audio, Array.isArray(list) ? list.length : null)} {audioFor === r.rel ? '▴' : '▾'}
                          </button>
                        )}
                      </div>
                    </td>
                    {type === 'tv' && (
                      <td className="num">
                        {r.role === 'episode' && (
                          <div className="row" style={{ flexWrap: 'nowrap', gap: 4 }}>
                            <span>S{String(season).padStart(2, '0')}E</span>
                            <input
                              type="number"
                              min={1}
                              value={epNo}
                              onChange={(e) => setRow(r.rel, { episode: Number(e.target.value) })}
                              style={{ width: 56 }}
                              title="Episode number"
                            />
                            <button className="small" disabled={epIndex === 0} onClick={() => move(r.rel, -1)} title="Earlier episode">
                              ↑
                            </button>
                            <button className="small" disabled={epIndex === episodeRows.length - 1} onClick={() => move(r.rel, 1)} title="Later episode">
                              ↓
                            </button>
                          </div>
                        )}
                      </td>
                    )}
                    <td>
                      {(r.role === 'extra' || r.role === 'episode') && (
                        <input
                          value={r.name}
                          onChange={(e) => setRow(r.rel, { name: e.target.value })}
                          placeholder={r.role === 'episode' ? episodeNames[epNo] || 'Episode name' : (r.rel.split('/').pop() ?? '').replace(/\.[^.]+$/, '')}
                          style={{ width: '100%', minWidth: 160 }}
                        />
                      )}
                    </td>
                  </tr>
                  {audioFor === r.rel && saved && (
                    <tr className="audio-tracks">
                      <td colSpan={type === 'tv' ? 7 : 6}>
                        <div className="stack" style={{ gap: 6 }}>
                          <div className="row">
                            <strong>Audio tracks to keep in {r.rel}</strong>
                            <span style={{ flex: 1 }} />
                            <button type="button" className="small" disabled={!r.audio} onClick={() => setRow(r.rel, { audio: undefined })}>
                              Keep all
                            </button>
                            <button type="button" className="small" onClick={() => setAudioFor(null)}>
                              Done
                            </button>
                          </div>
                          {list === undefined && <p className="muted" style={{ margin: 0 }}>Reading the audio tracks…</p>}
                          {list === 'error' && (
                            <div className="error">
                              Couldn't read this title's audio tracks.{' '}
                              <button type="button" className="small" onClick={() => loadTracks(r.rel)}>
                                Try again
                              </button>
                            </div>
                          )}
                          {Array.isArray(list) && list.length === 0 && <p className="muted" style={{ margin: 0 }}>This title has no audio tracks.</p>}
                          {Array.isArray(list) &&
                            list.map((t) => (
                              <div className="row track" key={t.index}>
                                <label className="inline">
                                  <input type="checkbox" checked={!r.audio || r.audio.includes(t.index)} onChange={(e) => setTrack(r, t.index, e.target.checked, list.length)} />
                                  Audio {t.index + 1}: {t.label}
                                </label>
                                <button type="button" className="small" title="Play this title with this audio track" onClick={() => setWatch({ rel: r.rel, start: 0, audio: t.index })}>
                                  ▶ Listen
                                </button>
                                {list.length > 1 && (
                                  <button
                                    type="button"
                                    className="small"
                                    disabled={r.audio?.length === 1 && r.audio[0] === t.index}
                                    onClick={() => setRow(r.rel, { audio: [t.index] })}
                                  >
                                    Only this one
                                  </button>
                                )}
                              </div>
                            ))}
                          <p className="muted" style={{ margin: 0 }}>
                            The saved file keeps the video, subtitles and chapters with only the ticked audio tracks, and the first ticked one plays by default.
                            Nothing is re-encoded, so it takes about as long as copying the file.
                            {fromLibrary && ' The file on the NAS is rewritten: the other tracks are removed from it.'}
                          </p>
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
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
              {plan.moves
                .map((m) => {
                  const audio = m.audio ? `  (audio ${m.audio.length === 1 ? 'track' : 'tracks'} ${m.audio.map((a) => a + 1).join(', ')} only)` : ''
                  return `${m.rel}  →  ${type === 'movie' ? 'movies' : 'tv'}/${m.dest}${audio}`
                })
                .join('\n')}
              {plan.reject.length > 0 && `\n\nMoved to Rejected: ${plan.reject.join(', ')}`}
            </div>
          </>
        )}
        {error && <div className="error">{error}</div>}
        {dupeUnresolved && <div className="muted">This looks like a movie you already have: reject it, add a version label, or confirm it's a different movie (above).</div>}
        <div className="row">
          <button className="primary" disabled={!canSave} onClick={save}>
            {busy === 'save' ? 'Saving…' : fromLibrary ? 'Rename on NAS' : 'Save to NAS'}
          </button>
          {!fromLibrary && (
            <button className="danger" disabled={!!busy} onClick={reject}>
              Reject rip
            </button>
          )}
          <button disabled={!!busy} onClick={() => done()}>
            {fromLibrary ? 'Cancel' : 'Skip for now'}
          </button>
        </div>
      </section>
      {zoom && rows.some((r) => r.rel === zoom.rel) && (
        <FrameViewer
          id={rip.id}
          row={rows.find((r) => r.rel === zoom.rel)!}
          start={zoom.frame}
          onClose={() => setZoom(null)}
          onPlay={(at) => {
            setZoom(null)
            setWatch({ rel: zoom.rel, start: at })
          }}
        />
      )}
      {watch && rows.some((r) => r.rel === watch.rel) && (
        <VideoPlayer id={rip.id} row={rows.find((r) => r.rel === watch.rel)!} start={watch.start} audio={watch.audio} onClose={() => setWatch(null)} />
      )}
    </>
  )
}
