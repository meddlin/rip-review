import { useState } from 'react'
import { Link, createFileRoute, useRouter } from '@tanstack/react-router'
import { errorText } from '~/lib/hooks'
import { parseEpisode, parseFolderName } from '~/lib/media'
import { editAlbum, getLibrary, rebuildAlbumMp3, rematchAlbum, renameMovie, renameShow, renumberSeason } from '~/server/fns'

type Tab = 'movies' | 'tv' | 'music'

export const Route = createFileRoute('/library')({
  validateSearch: (s: Record<string, unknown>): { tab: Tab; q: string } => ({
    tab: s.tab === 'tv' || s.tab === 'music' ? s.tab : 'movies',
    q: typeof s.q === 'string' ? s.q : '',
  }),
  loaderDeps: ({ search }) => search,
  loader: ({ deps }) => getLibrary({ data: { type: deps.tab, search: deps.q } }),
  component: Library,
  errorComponent: ({ error }) => <div className="banner bad">{(error as Error).message}</div>,
})

function Library() {
  const { tab, q } = Route.useSearch()
  const data = Route.useLoaderData()
  const navigate = Route.useNavigate()
  const [query, setQuery] = useState(q)
  return (
    <>
      <h1>Library</h1>
      <div className="row" style={{ marginBottom: '1rem' }}>
        {(['movies', 'tv', 'music'] as Tab[]).map((t) => (
          <Link key={t} to="/library" search={{ tab: t, q: '' }} className={`button ${t === tab ? 'primary' : ''}`} onClick={() => setQuery('')}>
            {t === 'tv' ? 'TV' : t[0].toUpperCase() + t.slice(1)}
          </Link>
        ))}
        <form
          className="row"
          style={{ flex: 1 }}
          onSubmit={(e) => {
            e.preventDefault()
            void navigate({ search: { tab, q: query } })
          }}
        >
          <input placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} style={{ flex: 1 }} />
          <button type="submit">Search</button>
        </form>
      </div>
      {data.movies.map((m) => <MovieRow key={m.name} movie={m} />)}
      {data.shows.map((s) => <ShowRow key={s.name} show={s} />)}
      {data.albums.map((a) => <AlbumRow key={a.id} album={a} />)}
      {data.movies.length + data.shows.length + data.albums.length === 0 && <p className="muted">Nothing found.</p>}
    </>
  )
}

function useAction() {
  const router = useRouter()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const act = async (f: () => Promise<unknown>) => {
    setBusy(true)
    setError('')
    try {
      await f()
      await router.invalidate()
      return true
    } catch (e) {
      setError(errorText(e))
      return false
    } finally {
      setBusy(false)
    }
  }
  return { act, error, busy }
}

function NameForm({ name, onSave, busy }: { name: string; busy: boolean; onSave: (v: { title: string; year: string; tmdbId: string | null; includeTmdbId: boolean }) => void }) {
  const p = parseFolderName(name)
  const [title, setTitle] = useState(p.title)
  const [year, setYear] = useState(p.year)
  const [tmdbId, setTmdbId] = useState(p.tmdbId ?? '')
  return (
    <form
      className="row"
      onSubmit={(e) => {
        e.preventDefault()
        onSave({ title, year, tmdbId: tmdbId.trim() || null, includeTmdbId: Boolean(tmdbId.trim()) })
      }}
    >
      <label>
        Title
        <input value={title} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label>
        Year
        <input value={year} onChange={(e) => setYear(e.target.value)} size={6} />
      </label>
      <label>
        TMDb id (optional)
        <input value={tmdbId} onChange={(e) => setTmdbId(e.target.value)} size={10} />
      </label>
      <button type="submit" className="primary" disabled={busy}>
        Rename
      </button>
    </form>
  )
}

/** Video files not named after the folder, e.g. ARM's "title_t03.mkv" saved as they were ripped. */
function unsortedFiles(movie: { name: string; files: string[] }) {
  const p = parseFolderName(movie.name)
  const stem = p.year ? `${p.title} (${p.year})` : p.title
  return movie.files.filter((f) => !f.startsWith(stem) || /_t\d+\.[^.]+$/.test(f))
}

function MovieRow({ movie }: { movie: { name: string; files: string[]; reviewId: string } }) {
  const [open, setOpen] = useState(false)
  const { act, error, busy } = useAction()
  const unsorted = unsortedFiles(movie)
  return (
    <div className="panel" style={{ padding: '0.6rem 0.8rem', marginBottom: '0.5rem' }}>
      <div className="row">
        <strong style={{ flex: 1 }}>{movie.name}</strong>
        {unsorted.length > 0 && <span className="badge warn">{unsorted.length} unsorted title(s)</span>}
        <span className="muted">{movie.files.length > 4 ? `${movie.files.length} video files` : movie.files.join(', ')}</span>
        <Link to="/video/$id" params={{ id: movie.reviewId }} className="button small" title="Look it up on TMDb and TheDiscDB, mark the main feature and bonus features, and rename the files in place">
          Review titles
        </Link>
        <button className="small" onClick={() => setOpen(!open)}>
          {open ? 'Close' : 'Edit'}
        </button>
      </div>
      {open && (
        <div className="stack" style={{ marginTop: '0.5rem' }}>
          <NameForm name={movie.name} busy={busy} onSave={(v) => act(() => renameMovie({ data: { name: movie.name, ...v } }))} />
          <p className="muted" style={{ margin: 0 }}>Renames the folder and the main video file(s). Jellyfin picks up the change on its next library scan.</p>
          {error && <div className="error">{error}</div>}
        </div>
      )}
    </div>
  )
}

type Show = { name: string; seasons: { season: number; folder: string; episodes: { file: string; episode: number }[] }[] }

function ShowRow({ show }: { show: Show }) {
  const [open, setOpen] = useState(false)
  const { act, error, busy } = useAction()
  const count = show.seasons.reduce((n, s) => n + s.episodes.length, 0)
  return (
    <div className="panel" style={{ padding: '0.6rem 0.8rem', marginBottom: '0.5rem' }}>
      <div className="row">
        <strong style={{ flex: 1 }}>{show.name}</strong>
        <span className="muted">
          {show.seasons.length} season(s), {count} episode(s)
        </span>
        <button className="small" onClick={() => setOpen(!open)}>
          {open ? 'Close' : 'Edit'}
        </button>
      </div>
      {open && (
        <div className="stack" style={{ marginTop: '0.5rem' }}>
          <NameForm name={show.name} busy={busy} onSave={(v) => act(() => renameShow({ data: { name: show.name, ...v } }))} />
          {error && <div className="error">{error}</div>}
          {show.seasons.map((s) => (
            <SeasonEditor key={s.folder} show={show.name} season={s} />
          ))}
        </div>
      )}
    </div>
  )
}

function episodeName(file: string) {
  const m = file.match(/S\d+E\d+(?:\s*-\s*(.*?))?\.[^.]+$/i)
  return m?.[1] ?? ''
}

function SeasonEditor({ show, season }: { show: string; season: Show['seasons'][number] }) {
  const [rows, setRows] = useState(() => season.episodes.map((e) => ({ file: e.file, episode: e.episode, name: episodeName(e.file) })))
  const { act, error, busy } = useAction()
  const changed = rows.some((r, i) => r.episode !== season.episodes[i].episode || r.name !== episodeName(season.episodes[i].file))
  return (
    <div>
      <h3>{season.folder}</h3>
      <table>
        <thead>
          <tr>
            <th>File</th>
            <th>Episode</th>
            <th>Name</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.file}>
              <td className="muted">{r.file}</td>
              <td>
                <input type="number" min={1} value={r.episode} style={{ width: 80 }} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, episode: Number(e.target.value) } : x)))} />
              </td>
              <td>
                <input value={r.name} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} style={{ width: '100%' }} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="row" style={{ marginTop: '0.4rem' }}>
        <button
          className="primary"
          disabled={!changed || busy}
          onClick={() => act(() => renumberSeason({ data: { show, seasonFolder: season.folder, season: season.season, episodes: rows } }))}
        >
          Rename episodes
        </button>
        {error && <span className="error">{error}</span>}
      </div>
      {parseEpisode(rows[0]?.file ?? '') === null && rows.length > 0 && <p className="muted">Some files have no SxxEyy number yet.</p>}
    </div>
  )
}

type Album = { id: string; albumartist: string; album: string; year: string; mbAlbumId: string; path: string }

function AlbumRow({ album }: { album: Album }) {
  const [open, setOpen] = useState(false)
  const [fields, setFields] = useState({ albumartist: album.albumartist, album: album.album, year: album.year, genre: '' })
  const [mbid, setMbid] = useState('')
  const { act, error, busy } = useAction()
  const changedFields = Object.fromEntries(
    Object.entries(fields).filter(([k, v]) => v !== '' && v !== (album as Record<string, string>)[k]),
  ) as Record<string, string>
  return (
    <div className="panel" style={{ padding: '0.6rem 0.8rem', marginBottom: '0.5rem' }}>
      <div className="row">
        <strong style={{ flex: 1 }}>
          {album.albumartist} – {album.album} {album.year && `(${album.year})`}
        </strong>
        {album.mbAlbumId ? (
          <a href={`https://musicbrainz.org/release/${album.mbAlbumId}`} target="_blank" rel="noreferrer" className="muted">
            MusicBrainz ↗
          </a>
        ) : (
          <span className="badge warn">no MusicBrainz match</span>
        )}
        <button className="small" onClick={() => setOpen(!open)}>
          {open ? 'Close' : 'Edit'}
        </button>
      </div>
      {open && (
        <div className="stack" style={{ marginTop: '0.5rem' }}>
          <div className="row">
            {(['albumartist', 'album', 'year', 'genre'] as const).map((k) => (
              <label key={k}>
                {k === 'albumartist' ? 'Album artist' : k[0].toUpperCase() + k.slice(1)}
                <input value={fields[k]} onChange={(e) => setFields({ ...fields, [k]: e.target.value })} size={k === 'year' ? 6 : 22} />
              </label>
            ))}
            <button className="primary" disabled={busy || !Object.keys(changedFields).length} onClick={() => act(() => editAlbum({ data: { id: album.id, fields: changedFields } }))}>
              Save tags
            </button>
          </div>
          <div className="row">
            <input placeholder="MusicBrainz release URL to re-match this album" value={mbid} onChange={(e) => setMbid(e.target.value)} style={{ flex: 1 }} />
            <button disabled={busy || !mbid.trim()} onClick={() => act(() => rematchAlbum({ data: { id: album.id, mbid } }))}>
              Re-match
            </button>
            <button disabled={busy} onClick={() => act(() => rebuildAlbumMp3({ data: { id: album.id } }))}>
              Rebuild MP3 copy
            </button>
          </div>
          <p className="muted" style={{ margin: 0 }}>
            Changes are written to the FLAC files (folders are renamed to match) and the MP3 copy is rebuilt. {album.path}
          </p>
          {error && <div className="error">{error}</div>}
        </div>
      )}
    </div>
  )
}
