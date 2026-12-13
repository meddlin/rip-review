import { useState, type ReactNode } from 'react'
import { Link, createFileRoute } from '@tanstack/react-router'
import { ArrowUpRight, ChevronDown, Disc3, Film, Library as LibraryIcon, ListVideo, Music, Pencil, RefreshCw, Save, Search, SearchX, Tv, type LucideIcon } from 'lucide-react'
import { EmptyState, ErrorText, Field, Mono, Notice, PageHeader, Spinner } from '~/components/app'
import { Badge } from '~/components/ui/badge'
import { Button } from '~/components/ui/button'
import { Input } from '~/components/ui/input'
import { useAction } from '~/lib/hooks'
import { parseEpisode, parseFolderName } from '~/lib/media'
import { cn } from '~/lib/utils'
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
  errorComponent: ({ error }) => <Notice tone="bad">{(error as Error).message}</Notice>,
})

const TABS: [Tab, string, LucideIcon][] = [
  ['movies', 'Movies', Film],
  ['tv', 'TV', Tv],
  ['music', 'Music', Music],
]

function Library() {
  const { tab, q } = Route.useSearch()
  const data = Route.useLoaderData()
  const navigate = Route.useNavigate()
  const [query, setQuery] = useState(q)
  const count = data.movies.length + data.shows.length + data.albums.length
  return (
    <>
      <PageHeader title="Library" icon={LibraryIcon} description="What's on the NAS. Fix names, sort out a movie's titles, renumber episodes or re-tag an album." />
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <nav aria-label="Library sections" className="inline-flex gap-1 rounded-lg bg-muted p-1">
          {TABS.map(([t, label, Icon]) => (
            <Link
              key={t}
              to="/library"
              search={{ tab: t, q: '' }}
              aria-current={t === tab ? 'page' : undefined}
              onClick={() => setQuery('')}
              className={cn(
                'inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-sm font-medium text-muted-foreground transition-all hover:text-foreground',
                t === tab && 'bg-card text-foreground shadow-sm',
              )}
            >
              <Icon className="size-4" aria-hidden />
              {label}
            </Link>
          ))}
        </nav>
        <form
          className="flex min-w-60 flex-1 gap-2"
          role="search"
          onSubmit={(e) => {
            e.preventDefault()
            void navigate({ search: { tab, q: query } })
          }}
        >
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input placeholder={`Search ${TABS.find(([t]) => t === tab)![1].toLowerCase()}`} value={query} onChange={(e) => setQuery(e.target.value)} className="bg-card pl-9" />
          </div>
          <Button type="submit" variant="outline" className="bg-card">
            Search
          </Button>
        </form>
      </div>
      {count > 0 && (
        <p className="mb-2 text-sm text-muted-foreground">
          {q ? (
            <>
              {count} result{count === 1 ? '' : 's'} for <span className="font-medium text-foreground">“{q}”</span>
            </>
          ) : (
            `${count} ${tab === 'music' ? (count === 1 ? 'album' : 'albums') : tab === 'tv' ? (count === 1 ? 'show' : 'shows') : count === 1 ? 'movie' : 'movies'}`
          )}
        </p>
      )}
      {count === 0 ? (
        <EmptyState icon={SearchX} title="Nothing found">
          {q ? 'Try fewer words, or check the spelling.' : 'This part of the library is empty, or the NAS folder is not reachable.'}
        </EmptyState>
      ) : (
        <ul className="divide-y overflow-hidden rounded-xl border bg-card shadow-xs">
          {data.movies.map((m) => (
            <MovieRow key={m.name} movie={m} />
          ))}
          {data.shows.map((s) => (
            <ShowRow key={s.name} show={s} />
          ))}
          {data.albums.map((a) => (
            <AlbumRow key={a.id} album={a} />
          ))}
        </ul>
      )}
    </>
  )
}

/** One entry in the list: icon, name, details, buttons, and the editor below it when open. */
function Row({ icon: Icon, title, meta, actions, open, children }: { icon: LucideIcon; title: ReactNode; meta?: ReactNode; actions: ReactNode; open: boolean; children?: ReactNode }) {
  return (
    <li className={cn('transition-colors', open ? 'bg-muted/30' : 'hover:bg-muted/30')}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:px-5">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-foreground">
          <Icon className="size-4.5" />
        </span>
        <div className="min-w-0 flex-1 basis-60">
          <div className="font-medium break-words">{title}</div>
          {meta && <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">{meta}</div>}
        </div>
        <div className="flex flex-wrap items-center gap-2">{actions}</div>
      </div>
      {open && <div className="flex animate-in flex-col gap-4 border-t border-dashed px-4 pt-4 pb-5 fade-in slide-in-from-top-1 sm:px-5 sm:pl-[4.25rem]">{children}</div>}
    </li>
  )
}

function EditToggle({ open, onClick }: { open: boolean; onClick: () => void }) {
  return (
    <Button size="sm" variant={open ? 'secondary' : 'ghost'} aria-expanded={open} onClick={onClick}>
      {open ? <ChevronDown className="rotate-180" /> : <Pencil />}
      {open ? 'Close' : 'Edit'}
    </Button>
  )
}

function NameForm({ name, onSave, busy }: { name: string; busy: boolean; onSave: (v: { title: string; year: string; tmdbId: string | null; includeTmdbId: boolean }) => void }) {
  const p = parseFolderName(name)
  const [title, setTitle] = useState(p.title)
  const [year, setYear] = useState(p.year)
  const [tmdbId, setTmdbId] = useState(p.tmdbId ?? '')
  return (
    <form
      className="flex flex-wrap items-end gap-3"
      onSubmit={(e) => {
        e.preventDefault()
        onSave({ title, year, tmdbId: tmdbId.trim() || null, includeTmdbId: Boolean(tmdbId.trim()) })
      }}
    >
      <Field label="Title" className="min-w-52 flex-[2_1_14rem]">
        <Input value={title} onChange={(e) => setTitle(e.target.value)} className="bg-card" />
      </Field>
      <Field label="Year" className="w-24">
        <Input value={year} onChange={(e) => setYear(e.target.value)} inputMode="numeric" className="bg-card" />
      </Field>
      <Field label="TMDb id (optional)" className="w-36">
        <Input value={tmdbId} onChange={(e) => setTmdbId(e.target.value)} inputMode="numeric" className="bg-card" />
      </Field>
      <Button type="submit" disabled={busy}>
        {busy ? <Spinner /> : <Save />}
        Rename
      </Button>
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
    <Row
      icon={Film}
      open={open}
      title={movie.name}
      meta={
        <>
          {unsorted.length > 0 && (
            <Badge variant="outline" className="border-warning/30 bg-warning-soft text-warning">
              {unsorted.length} unsorted title{unsorted.length === 1 ? '' : 's'}
            </Badge>
          )}
          <span className="break-all">{movie.files.length > 4 ? `${movie.files.length} video files` : movie.files.join(', ')}</span>
        </>
      }
      actions={
        <>
          <Button asChild size="sm" variant="outline" title="Look it up on TMDb and TheDiscDB, mark the main feature and bonus features, and rename the files in place">
            <Link to="/video/$id" params={{ id: movie.reviewId }}>
              <ListVideo />
              Review titles
            </Link>
          </Button>
          <EditToggle open={open} onClick={() => setOpen(!open)} />
        </>
      }
    >
      <NameForm name={movie.name} busy={busy} onSave={(v) => act(() => renameMovie({ data: { name: movie.name, ...v } }))} />
      <p className="text-xs text-muted-foreground">Renames the folder and the main video file(s). Jellyfin picks up the change on its next library scan.</p>
      {error && <ErrorText>{error}</ErrorText>}
    </Row>
  )
}

type Show = { name: string; seasons: { season: number; folder: string; episodes: { file: string; episode: number }[] }[] }

function ShowRow({ show }: { show: Show }) {
  const [open, setOpen] = useState(false)
  const { act, error, busy } = useAction()
  const count = show.seasons.reduce((n, s) => n + s.episodes.length, 0)
  return (
    <Row
      icon={Tv}
      open={open}
      title={show.name}
      meta={
        <span>
          {show.seasons.length} season{show.seasons.length === 1 ? '' : 's'} · {count} episode{count === 1 ? '' : 's'}
        </span>
      }
      actions={<EditToggle open={open} onClick={() => setOpen(!open)} />}
    >
      <NameForm name={show.name} busy={busy} onSave={(v) => act(() => renameShow({ data: { name: show.name, ...v } }))} />
      {error && <ErrorText>{error}</ErrorText>}
      {show.seasons.map((s) => (
        <SeasonEditor key={s.folder} show={show.name} season={s} />
      ))}
    </Row>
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
    <div className="overflow-hidden rounded-lg border bg-card">
      <div className="flex flex-wrap items-center gap-3 border-b px-4 py-2.5">
        <h3 className="flex flex-1 items-center gap-2 text-sm font-semibold">
          <Disc3 className="size-4 text-muted-foreground" />
          {season.folder}
        </h3>
        {error && <ErrorText>{error}</ErrorText>}
        <Button
          size="sm"
          disabled={!changed || busy}
          onClick={() => act(() => renumberSeason({ data: { show, seasonFolder: season.folder, season: season.season, episodes: rows } }))}
        >
          {busy ? <Spinner /> : <Save />}
          Rename episodes
        </Button>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
            <tr>
              <th className="px-4 py-2 font-medium">File</th>
              <th className="px-2 py-2 font-medium">Episode</th>
              <th className="px-4 py-2 font-medium">Name</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {rows.map((r, i) => (
              <tr key={r.file} className={cn(r.episode !== season.episodes[i].episode || r.name !== episodeName(season.episodes[i].file) ? 'bg-accent/40' : '')}>
                <td className="px-4 py-1.5 text-muted-foreground">
                  <Mono>{r.file}</Mono>
                </td>
                <td className="px-2 py-1.5">
                  <Input
                    type="number"
                    min={1}
                    value={r.episode}
                    aria-label={`Episode number of ${r.file}`}
                    className="h-8 w-20 tabular-nums"
                    onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, episode: Number(e.target.value) } : x)))}
                  />
                </td>
                <td className="px-4 py-1.5">
                  <Input
                    value={r.name}
                    aria-label={`Episode name of ${r.file}`}
                    className="h-8 min-w-48"
                    onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {parseEpisode(rows[0]?.file ?? '') === null && rows.length > 0 && <p className="border-t px-4 py-2 text-xs text-muted-foreground">Some files have no SxxEyy number yet.</p>}
    </div>
  )
}

type Album = { id: string; albumartist: string; album: string; year: string; mbAlbumId: string; path: string }

const ALBUM_FIELDS = [
  ['albumartist', 'Album artist', 'flex-[2_1_12rem]'],
  ['album', 'Album', 'flex-[2_1_12rem]'],
  ['year', 'Year', 'w-24'],
  ['genre', 'Genre', 'flex-[1_1_9rem]'],
] as const

function AlbumRow({ album }: { album: Album }) {
  const [open, setOpen] = useState(false)
  const [fields, setFields] = useState({ albumartist: album.albumartist, album: album.album, year: album.year, genre: '' })
  const [mbid, setMbid] = useState('')
  const { act, error, busy } = useAction()
  const changedFields = Object.fromEntries(
    Object.entries(fields).filter(([k, v]) => v !== '' && v !== (album as Record<string, string>)[k]),
  ) as Record<string, string>
  return (
    <Row
      icon={Music}
      open={open}
      title={
        <>
          {album.albumartist} – {album.album} {album.year && <span className="font-normal text-muted-foreground">({album.year})</span>}
        </>
      }
      meta={
        album.mbAlbumId ? (
          <a href={`https://musicbrainz.org/release/${album.mbAlbumId}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 hover:text-primary hover:underline">
            MusicBrainz
            <ArrowUpRight className="size-3" aria-hidden />
          </a>
        ) : (
          <Badge variant="outline" className="border-warning/30 bg-warning-soft text-warning">
            no MusicBrainz match
          </Badge>
        )
      }
      actions={<EditToggle open={open} onClick={() => setOpen(!open)} />}
    >
      <div className="flex flex-wrap items-end gap-3">
        {ALBUM_FIELDS.map(([k, label, width]) => (
          <Field key={k} label={label} className={width}>
            <Input value={fields[k]} onChange={(e) => setFields({ ...fields, [k]: e.target.value })} className="bg-card" />
          </Field>
        ))}
        <Button disabled={busy || !Object.keys(changedFields).length} onClick={() => act(() => editAlbum({ data: { id: album.id, fields: changedFields } }))}>
          <Save />
          Save tags
        </Button>
      </div>
      <div className="flex flex-wrap gap-2">
        <Input
          placeholder="MusicBrainz release URL to re-match this album"
          aria-label="MusicBrainz release URL"
          value={mbid}
          onChange={(e) => setMbid(e.target.value)}
          className="min-w-60 flex-1 bg-card"
        />
        <Button variant="outline" className="bg-card" disabled={busy || !mbid.trim()} onClick={() => act(() => rematchAlbum({ data: { id: album.id, mbid } }))}>
          Re-match
        </Button>
        <Button variant="outline" className="bg-card" disabled={busy} onClick={() => act(() => rebuildAlbumMp3({ data: { id: album.id } }))}>
          <RefreshCw />
          Rebuild MP3 copy
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Changes are written to the FLAC files (folders are renamed to match) and the MP3 copy is rebuilt. <Mono className="text-xs">{album.path}</Mono>
      </p>
      {error && <ErrorText>{error}</ErrorText>}
    </Row>
  )
}
