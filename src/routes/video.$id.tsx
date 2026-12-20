import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { createFileRoute, useRouter } from '@tanstack/react-router'
import {
  ArrowRight,
  AudioLines,
  Ban,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CircleAlert,
  CircleCheck,
  Database,
  Disc3,
  Film,
  FolderOpen,
  Headphones,
  Play,
  Save,
  Search,
  Tv,
  X,
} from 'lucide-react'
import { toast } from 'sonner'
import { CheckField, ErrorText, Field, Mono, Notice, PageHeader, Section, Segmented, Spinner } from '~/components/app'
import { Badge } from '~/components/ui/badge'
import { Button } from '~/components/ui/button'
import { Input } from '~/components/ui/input'
import { NativeSelect, NativeSelectOption } from '~/components/ui/native-select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '~/components/ui/table'
import { errorText, useAsync, useDebounced } from '~/lib/hooks'
import { EXTRA_FOLDERS, formatClock, formatLength, formatSize, type ExtraFolder, type VideoRole } from '~/lib/media'
import { isConfident, type DiscMatch } from '~/lib/discdb'
import { clashingDests, destKey, type PlanFile } from '~/lib/plan'
import { cn } from '~/lib/utils'
import { VideoPlayer, darkButton } from '~/components/VideoPlayer'
import { NasPanel } from '~/components/NasPanel'
import { checkAudio, checkVideoTarget, discdbLookup, getVideoRip, previewVideoSave, rejectRip, saveVideo, tmdbEpisodes, tmdbSearch } from '~/server/fns'
import { ExternalLink } from './__root'

export const Route = createFileRoute('/video/$id')({
  loader: ({ params }) => getVideoRip({ data: { id: params.id } }),
  component: VideoReview,
  errorComponent: ({ error }) => (
    <Notice tone="bad" title="Couldn't open this rip">
      {(error as Error).message}
    </Notice>
  ),
})

type Row = PlanFile & { size: number; modified: number; length: number | null; name: string; note?: string }
type Tmdb = Awaited<ReturnType<typeof tmdbSearch>>[number]
type Track = { index: number; label: string }
type AudioCheck = Awaited<ReturnType<typeof checkAudio>>
type TrackChoice = 'keep' | 'commentary' | 'drop'

/** Roles whose file is saved, so its audio tracks can be chosen. */
const SAVED_ROLES: VideoRole[] = ['main', 'extra', 'episode']

/** "Audio: all 12 tracks" / "Audio: only track 12" / "Audio: 3 of 12 tracks" for the row's button. */
function audioSummary(audio: number[] | undefined, count: number | null, commentary: number[] = []) {
  const kept = audio ?? (count === null ? undefined : Array.from({ length: count }, (_, i) => i))
  const own = kept?.filter((t) => !commentary.includes(t))
  const extra = commentary.length ? ` + ${commentary.length === 1 ? 'commentary' : `${commentary.length} commentaries`}` : ''
  if (!own) return 'Audio: all tracks'
  if (own.length === count) return (count === 1 ? 'Audio: 1 track' : `Audio: all ${count} tracks`) + extra
  if (own.length === 0) return 'Audio: none' + extra
  if (own.length === 1) return `Audio: only track ${own[0] + 1}` + extra
  return `Audio: ${own.length}${count === null ? '' : ` of ${count}`} tracks` + extra
}

/** What the audio check made of one track, for its line in the audio list. */
function verdictText(t: AudioCheck['tracks'][number]) {
  if (t.model) return t.model.commentary ? 'commentary (audio model)' : 'not a commentary (audio model)'
  switch (t.verdict) {
    case 'main':
      return ''
    case 'same':
      return `same as audio ${(t.against ?? 0) + 1}`
    case 'commentary':
      return 'commentary'
    case 'dub':
      return 'dub'
    case 'unrelated':
      return 'different soundtrack'
    default:
      return 'not sure'
  }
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

const KIND_LABEL = { movies: 'Movie', tv: 'TV', unidentified: 'Unidentified' } as const

const TYPE_OPTIONS = [
  [
    'movie',
    <>
      <Film />
      Movie
    </>,
  ],
  [
    'tv',
    <>
      <Tv />
      TV show
    </>,
  ],
] as const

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
      className="m-auto w-[95vw] max-w-[min(1280px,95vw)] cursor-zoom-out rounded-xl border border-white/10 bg-zinc-950 p-3 text-white shadow-2xl"
      onClose={onClose}
      onClick={onClose}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft') step(-1)
        else if (e.key === 'ArrowRight') step(1)
      }}
    >
      <img
        className="block max-h-[calc(90vh-4rem)] w-full rounded-lg bg-black bg-contain bg-center bg-no-repeat object-contain"
        alt={`${row.rel}, frame ${i + 1} of ${FRAMES.length}`}
        src={thumbUrl(id, row, FRAMES[i], true)}
        style={{ backgroundImage: `url("${thumbUrl(id, row, FRAMES[i])}")` }}
      />
      <div className="mt-3 flex cursor-default items-center gap-1" onClick={(e) => e.stopPropagation()}>
        <Button size="icon-sm" variant="ghost" className={darkButton} onClick={() => step(-1)} aria-label="Previous frame">
          <ChevronLeft />
        </Button>
        <span className="min-w-0 truncate px-1 text-sm text-white/70 tabular-nums">
          {row.rel} · {Math.round(FRAMES[i] * 100)}% in{row.length ? ` (${formatLength(row.length * FRAMES[i])})` : ''} · {i + 1}/{FRAMES.length}
        </span>
        <Button size="icon-sm" variant="ghost" className={darkButton} onClick={() => step(1)} aria-label="Next frame">
          <ChevronRight />
        </Button>
        <span className="flex-1" />
        <Button size="sm" className="shrink-0 bg-white text-zinc-950 hover:bg-white/85" onClick={() => onPlay((row.length ?? 0) * FRAMES[i])}>
          <Play className="fill-current" />
          Play from here
        </Button>
        <Button size="sm" variant="ghost" className={cn(darkButton, 'shrink-0')} onClick={onClose}>
          <X />
          Close
        </Button>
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
  const [checks, setChecks] = useState<Record<string, AudioCheck | 'error'>>({})
  const [checking, setChecking] = useState<string | null>(null)

  // Listen for commentaries in each title that would be saved, one at a time (a few seconds each)
  useEffect(() => {
    if (checking) return
    const next = rows.find((r) => SAVED_ROLES.includes(r.role) && !(r.rel in checks))
    if (!next) return
    setChecking(next.rel)
    checkAudio({ data: { id: rip.id, rel: next.rel } })
      .then(
        (c) => setChecks((m) => ({ ...m, [next.rel]: c })),
        () => setChecks((m) => ({ ...m, [next.rel]: 'error' })),
      )
      .finally(() => setChecking(null))
  }, [rows, checks, checking, rip.id])
  const checkOf = (rel: string) => {
    const c = checks[rel]
    return c && c !== 'error' ? c : null
  }
  /** A title's commentary tracks that are saved on their own: the ones found, until the tracks are chosen by hand. */
  const commentaryOf = (r: Row): number[] => {
    if (r.commentary) return r.commentary
    const c = checkOf(r.rel)
    // A title already in the library is rewritten in place, with no new files beside it. Tracks chosen by hand
    // (e.g. a commentary copy of the movie kept with only its commentary) are left as they were chosen.
    if (fromLibrary || r.audio || !c || c.tracks.length < 2) return []
    return c.tracks.filter((t) => t.commentary).map((t) => t.track)
  }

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
    return discdbLookup({ data: { ...k, files: rip.files.map((f) => ({ rel: f.rel, length: f.length, audio: f.audio })) } })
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
        return { ...r, role: s.role, extraFolder: s.extraFolder ?? r.extraFolder, name: s.role === 'main' ? '' : (s.name ?? ''), episode: s.episode, audio: s.audio, commentaryFor: s.commentaryFor, note: s.note }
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
    files: rows.map((r) => {
      const { rel, role, extraFolder, order, name, episode, audio, commentaryFor } = r
      const commentary = commentaryOf(r)
      return { rel, role, extraFolder, order, name, episode, audio, commentaryFor, ...(commentary.length && { commentary }) }
    }),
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
  /** Where one audio track goes: kept in the title, saved on its own as a commentary, or left out. */
  const trackChoice = (r: Row, index: number): TrackChoice =>
    commentaryOf(r).includes(index) ? 'commentary' : !r.audio || r.audio.includes(index) ? 'keep' : 'drop'
  /** Choose where one track goes; from then on the title's commentaries are the ones chosen here. */
  const setTrack = (r: Row, index: number, choice: TrackChoice, count: number) => {
    const all = Array.from({ length: count }, (_, i) => i)
    const commentary = commentaryOf(r).filter((i) => i !== index)
    const kept = (r.audio ?? all).filter((i) => i !== index && !commentary.includes(i))
    if (choice === 'keep') kept.push(index)
    if (choice === 'commentary') commentary.push(index)
    const audio = [...kept, ...commentary].sort((a, b) => a - b) // the plan leaves the commentaries out of the title itself
    setRow(r.rel, { audio: audio.length === count ? undefined : audio, commentary: commentary.sort((a, b) => a - b) })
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
      toast.success(fromLibrary ? `Renaming ${rip.name} on the NAS` : `Saving ${title || rip.name}`, {
        description: fromLibrary ? 'Running in the background: watch its progress in the corner.' : 'Queued: copying to the NAS in the background.',
      })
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
      toast('Moved to Rejected', { description: rip.name })
      await router.navigate({ to: '/' })
    } catch (e) {
      setError(errorText(e))
      setBusy('')
    }
  }

  const plan = preview.data?.plan
  // Rows to mark in "Will be saved as": titles that share a file name, and files already on the NAS
  const clashes = useMemo(() => clashingDests(plan?.moves ?? []), [plan])
  const onNasDests = useMemo(() => new Set((preview.data?.conflicts ?? []).map(destKey)), [preview.data])
  const dupes = target.data?.duplicates ?? []
  const history = target.data?.history ?? []
  // A movie that looks like one already on the NAS needs an explicit choice before saving
  const longest = Math.max(0, ...rows.map((r) => r.length ?? 0))
  const shortMain = type === 'movie' && longest > 0 && longest < 40 * 60 ? longest : 0
  const dupeUnresolved = type === 'movie' && dupes.length > 0 && !versionLabel.trim() && !keepSeparate
  const canSave = !!plan && !plan.errors.length && !preview.data?.conflicts.length && !preview.data?.problems.length && !busy && !dupeUnresolved

  const status: { tone: 'ok' | 'bad' | 'wait' | 'warn'; text: string } = busy === 'save'
    ? { tone: 'wait', text: fromLibrary ? 'Renaming…' : 'Saving…' }
    : preview.error
      ? { tone: 'bad', text: "Couldn't work out the new file names (see above)." }
      : !plan
        ? { tone: 'wait', text: 'Working out the new file names…' }
        : plan.errors.length || preview.data!.problems.length || preview.data!.conflicts.length
          ? { tone: 'bad', text: 'Fix the problems under "Will be saved as" first.' }
          : dupeUnresolved
            ? { tone: 'warn', text: "This looks like a movie you already have: reject it, add a version label, or confirm it's a different movie (above)." }
            : {
                tone: 'ok',
                text: `Ready to ${fromLibrary ? 'rename' : 'save'}: ${plan.moves.length} file${plan.moves.length === 1 ? '' : 's'} to ${type === 'movie' ? 'movies' : 'tv'}/`,
              }

  return (
    <>
      <PageHeader
        title={rip.name}
        icon={fromLibrary ? FolderOpen : Disc3}
        description={
          fromLibrary ? (
            <>
              Already in the library at <Mono>movies/{rip.name}</Mono>. Saving renames and sorts these files on the NAS (nothing is copied or overwritten); titles
              marked "Not wanted" move to Rejected.
            </>
          ) : (
            <>
              {rip.kind === 'unidentified' ? 'ARM could not identify this disc.' : `ARM filed this as ${rip.kind}.`} Disc label: {rip.label || 'unknown'}
              {rip.imdbId && ` · IMDb ${rip.imdbId}`}
            </>
          )
        }
        actions={
          <>
            {fromLibrary ? (
              <Badge variant="secondary">In the library</Badge>
            ) : (
              <Badge variant="outline" className={cn(rip.kind === 'unidentified' && 'border-warning/30 bg-warning-soft text-warning')}>
                {KIND_LABEL[rip.kind]}
              </Badge>
            )}
            <Badge variant="secondary">
              {rows.length} title{rows.length === 1 ? '' : 's'}
            </Badge>
          </>
        }
      />

      <div className="flex flex-col gap-5">
        {shortMain > 0 && (
          <Notice tone="warn" title="The main feature is under 40 minutes">
            The longest title in this rip is {Math.round(shortMain / 60)} min, so the film itself may be missing. Check ARM's working folders on the Queue page for the rest of
            this disc, and the job's log in ARM, before saving.
          </Notice>
        )}
        {(dupes.length > 0 || history.length > 0) && (
          <Notice tone="warn" title="This may already be on the NAS.">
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
            <p className="mt-2">
              {type === 'movie'
                ? `Reject this rip if it's the same disc. To keep both, give it a version label (e.g. "4K" or "Director's Cut"): it's saved next to the existing copy and Jellyfin shows both versions.`
                : `Reject this rip if you've already saved this disc. Otherwise check the season and episode numbers below; nothing on the NAS is overwritten.`}
            </p>
            {type === 'movie' && dupes.length > 0 && (
              <CheckField className="mt-2 font-medium text-foreground" checked={keepSeparate} onChange={(e) => setKeepSeparate(e.target.checked)}>
                It's a different movie with the same title: save it as a separate movie
              </CheckField>
            )}
          </Notice>
        )}

        <div className="grid items-start gap-5 md:grid-cols-2">
          <Section step={1} title="What is it?" bodyClassName="flex flex-col gap-4">
            <Segmented label="Movie or TV show" options={TYPE_OPTIONS} value={type} onChange={changeType} />
            <div className="flex gap-4">
              {poster && <img className="h-36 w-24 shrink-0 animate-in rounded-lg bg-muted object-cover shadow-md fade-in" src={poster} alt="" />}
              <div className="flex min-w-0 flex-1 flex-col gap-3">
                <Field label="Title">
                  <Input value={title} onChange={(e) => setTitle(e.target.value)} />
                </Field>
                <div className="flex flex-wrap gap-3">
                  <Field label="Year" className="w-24">
                    <Input value={year} onChange={(e) => setYear(e.target.value)} inputMode="numeric" />
                  </Field>
                  {type === 'movie' && (
                    <Field label="Version label (optional)" className="min-w-40 flex-1">
                      <Input value={versionLabel} onChange={(e) => setVersionLabel(e.target.value)} placeholder="4K, Director's Cut" />
                    </Field>
                  )}
                </div>
                <CheckField checked={includeTmdbId} onChange={(e) => setIncludeTmdbId(e.target.checked)}>
                  Add [tmdbid-…] to the folder name{' '}
                  <span className="text-muted-foreground">{tmdbId ? `(${tmdbId})` : '(pick a TMDb match)'}</span>
                </CheckField>
              </div>
            </div>
            {type === 'tv' && (
              <div className="flex flex-wrap items-end gap-3 rounded-lg bg-muted/60 p-3">
                <Field label="Season" className="w-24">
                  <Input type="number" min={0} value={season} onChange={(e) => setSeason(Number(e.target.value))} />
                </Field>
                <Field label="First episode on this disc" className="w-44">
                  <Input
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
                  />
                </Field>
                {tmdbId && (
                  <CheckField className="pb-2" checked={useEpisodeNames} onChange={(e) => setUseEpisodeNames(e.target.checked)}>
                    Episode names from TMDb
                  </CheckField>
                )}
                {nextEp > 1 && firstEpisode === null && <p className="w-full text-xs text-muted-foreground">Season {season} has episodes up to E{nextEp - 1} on the NAS.</p>}
              </div>
            )}
          </Section>

          <Section step={2} title="Look up on TMDb" bodyClassName="flex flex-col gap-3">
            {!session.config.tmdbConfigured ? (
              <Notice tone="info">Set TMDB_API_KEY in .env to search titles and get episode names.</Notice>
            ) : (
              <>
                <form
                  className="flex gap-2"
                  onSubmit={(e) => {
                    e.preventDefault()
                    void search()
                  }}
                >
                  <div className="relative min-w-0 flex-1">
                    <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                    <Input value={query} onChange={(e) => setQuery(e.target.value)} className="pl-9" aria-label="Search TMDb" />
                  </div>
                  <Button type="submit" variant="secondary">
                    <Search />
                    Search
                  </Button>
                </form>
                <div className="-mx-1 flex max-h-[34rem] flex-col gap-2 overflow-auto px-1 py-1">
                  {results?.length === 0 && <p className="py-4 text-center text-sm text-muted-foreground">No results.</p>}
                  {results === null && <p className="py-4 text-center text-sm text-muted-foreground">Search to find the movie or show and fill in its title, year and TMDb id.</p>}
                  {results?.map((r) => {
                    const selected = tmdbId === r.id
                    return (
                      <button
                        key={r.id}
                        type="button"
                        aria-pressed={selected}
                        className={cn(
                          'relative flex w-full items-start gap-3 rounded-lg border bg-card p-2.5 text-left transition-all hover:border-primary/40 hover:bg-accent/40 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none',
                          selected && 'border-primary bg-accent/50 ring-2 ring-primary',
                        )}
                        onClick={() => {
                          setTitle(r.title)
                          setYear(r.year)
                          setTmdbId(r.id)
                          setPoster(r.poster)
                        }}
                      >
                        {r.poster ? (
                          <img className="h-18 w-12 shrink-0 rounded-md bg-muted object-cover" src={r.poster} alt="" loading="lazy" />
                        ) : (
                          <div className="flex h-18 w-12 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
                            <Film className="size-5" />
                          </div>
                        )}
                        <div className="flex min-w-0 flex-col gap-0.5 pr-6">
                          <strong className="leading-snug">
                            {r.title} {r.year && <span className="font-normal text-muted-foreground">({r.year})</span>}
                          </strong>
                          <span className="line-clamp-2 text-xs text-muted-foreground">{r.overview.slice(0, 160)}</span>
                        </div>
                        {selected && (
                          <span className="absolute top-2 right-2 flex size-5 animate-pop items-center justify-center rounded-full bg-primary text-primary-foreground">
                            <Check className="size-3.5" />
                          </span>
                        )}
                      </button>
                    )
                  })}
                </div>
              </>
            )}
          </Section>
        </div>

        <Section step={3} title="TheDiscDB" description="names, types and episode numbers for this disc's titles" bodyClassName="flex flex-col gap-3">
          {!title.trim() && <p className="text-sm text-muted-foreground">Set a title to look this disc up.</p>}
          {title.trim() && disc.loading && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Spinner />
              Looking up "{title}"…
            </p>
          )}
          {disc.error && <ErrorText>{disc.error}</ErrorText>}
          {title.trim() && !disc.loading && !disc.error && matches.length === 0 && (
            <p className="text-sm text-muted-foreground">
              No matching disc on TheDiscDB (or not this edition). Type names below; you can also add the disc at{' '}
              <a href="https://thediscdb.com" target="_blank" rel="noreferrer" className="font-medium text-primary hover:underline">
                thediscdb.com
              </a>
              .
            </p>
          )}
          {matches.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <div className="min-w-0 flex-1 basis-72 [&>[data-slot=native-select-wrapper]]:w-full">
                <NativeSelect aria-label="TheDiscDB disc" value={discPick} onChange={(e) => setDiscPick(Number(e.target.value))}>
                  {matches.map((m, i) => (
                    <NativeSelectOption key={i} value={i}>
                      {m.media} {m.year ? `(${m.year})` : ''} — {m.release} / {m.disc} [{m.format}]: {m.named} of {m.total} titles named
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </div>
              <Button onClick={() => applyMatch(discPick)} disabled={discApplied === discPick}>
                {discApplied === discPick ? <Check /> : <Database />}
                {discApplied === discPick ? 'Applied' : 'Apply'}
              </Button>
              {discApplied !== null && (
                <Button variant="outline" onClick={clearMatch}>
                  Clear
                </Button>
              )}
            </div>
          )}
          {discApplied !== null && matches[discApplied] && (
            <Notice tone="ok">
              Filled in from {matches[discApplied].release} / {matches[discApplied].disc}. Titles are matched by length and order on the disc; check anything marked
              below.
            </Notice>
          )}
        </Section>

        <Section step={4} title="Titles on the disc" bodyClassName="flex flex-col gap-3 p-0 pb-4">
          {session.config.discViewerPort > 0 && !fromLibrary && (
            <Notice tone="info" className="mx-5 mt-4">
              Not sure which file is which? Put the disc back in the drive and open the{' '}
              <ExternalLink port={session.config.discViewerPort} label="disc viewer" className="text-current" />: pick an item in the disc's menu, then find the file with
              the same length here (hover a length for the exact time).
            </Notice>
          )}
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="pl-5">Preview</TableHead>
                <TableHead>File</TableHead>
                <TableHead>Length</TableHead>
                <TableHead>Size</TableHead>
                <TableHead>What is it?</TableHead>
                {type === 'tv' && <TableHead>Episode</TableHead>}
                <TableHead className="w-full pr-5">Name</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => {
                const epIndex = episodeRows.findIndex((e) => e.rel === r.rel)
                const epNo = r.role === 'episode' ? episodeNumber(r) : 0
                const saved = SAVED_ROLES.includes(r.role)
                const list = tracks[r.rel]
                const open = audioFor === r.rel && saved
                const check = checkOf(r.rel)
                const commentary = commentaryOf(r)
                const trackCount = Array.isArray(list) ? list.length : (check?.tracks.length ?? null)
                const onlyTrackIsCommentary = check?.tracks.length === 1 && check.tracks[0].commentary
                const unwanted = !saved
                return (
                  <Fragment key={r.rel}>
                    <TableRow className={cn('align-top', open && 'border-b-0 bg-muted/30', unwanted && 'text-muted-foreground')}>
                      <TableCell className="pl-5">
                        <div className={cn('flex gap-1.5 transition-opacity', unwanted && 'opacity-50 hover:opacity-100')}>
                          {FRAMES.map((p, i) => (
                            <button
                              key={p}
                              type="button"
                              title="Show larger"
                              className="cursor-zoom-in overflow-hidden rounded-md leading-none ring-primary ring-offset-2 ring-offset-card transition-all hover:ring-2 focus-visible:ring-2 focus-visible:outline-none"
                              onClick={() => setZoom({ rel: r.rel, frame: i })}
                            >
                              <img className="aspect-video w-24 bg-black object-cover xl:w-32" loading="lazy" alt={`${r.rel}, frame ${i + 1}`} src={thumbUrl(rip.id, r, p)} />
                            </button>
                          ))}
                          <button
                            type="button"
                            className="flex w-10 shrink-0 items-center justify-center rounded-md bg-muted text-foreground transition-colors hover:bg-primary hover:text-primary-foreground focus-visible:bg-primary focus-visible:text-primary-foreground focus-visible:outline-none"
                            title="Watch this title"
                            aria-label={`Watch ${r.rel}`}
                            onClick={() => setWatch({ rel: r.rel, start: 0 })}
                          >
                            <Play className="size-4 fill-current" />
                          </button>
                        </div>
                      </TableCell>
                      <TableCell className="whitespace-normal">
                        <Mono className="text-foreground">{r.rel}</Mono>
                        {r.note && (
                          <div className="mt-1 flex max-w-64 items-start gap-1 text-xs text-warning">
                            <CircleAlert className="mt-0.5 size-3 shrink-0" aria-hidden />
                            {r.note}
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="tabular-nums" title={formatClock(r.length)}>
                        {formatLength(r.length)}
                      </TableCell>
                      <TableCell className="text-muted-foreground tabular-nums">{formatSize(r.size)}</TableCell>
                      <TableCell>
                        <div className="flex flex-col items-start gap-1.5">
                          <NativeSelect size="sm" aria-label={`What ${r.rel} is`} value={r.role} onChange={(e) => setRow(r.rel, { role: e.target.value as VideoRole })} className="min-w-40">
                            {ROLE_OPTIONS[type].map((o) => (
                              <NativeSelectOption key={o.value} value={o.value}>
                                {o.label}
                              </NativeSelectOption>
                            ))}
                          </NativeSelect>
                          {r.role === 'extra' && (
                            <NativeSelect
                              size="sm"
                              aria-label={`Bonus feature folder for ${r.rel}`}
                              value={r.extraFolder}
                              onChange={(e) => setRow(r.rel, { extraFolder: e.target.value as ExtraFolder })}
                              className="min-w-40 font-mono text-xs"
                            >
                              {EXTRA_FOLDERS.map((f) => (
                                <NativeSelectOption key={f} value={f}>
                                  {f}/
                                </NativeSelectOption>
                              ))}
                            </NativeSelect>
                          )}
                          {saved && (
                            <Button
                              type="button"
                              size="xs"
                              variant={r.audio ? 'secondary' : 'ghost'}
                              className={cn('text-muted-foreground', r.audio && 'bg-accent text-accent-foreground')}
                              aria-expanded={audioFor === r.rel}
                              title="Choose which audio tracks the saved file keeps"
                              onClick={() => toggleAudioList(r.rel)}
                            >
                              <AudioLines />
                              {audioSummary(r.audio, trackCount, commentary)}
                              <ChevronDown className={cn('transition-transform', audioFor === r.rel && 'rotate-180')} />
                            </Button>
                          )}
                          {saved && checking === r.rel && (
                            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                              <Spinner className="size-3" />
                              Listening for commentaries…
                            </span>
                          )}
                          {saved && commentary.length > 0 && (
                            <span className="flex max-w-64 items-start gap-1 text-xs text-accent-foreground">
                              <Headphones className="mt-0.5 size-3 shrink-0" aria-hidden />
                              {commentary.length === 1 ? `Audio ${commentary[0] + 1} is a commentary` : `Audio ${commentary.map((t) => t + 1).join(', ')} are commentaries`}: saved as{' '}
                              {commentary.length === 1 ? 'its own bonus feature' : 'bonus features of their own'}.
                            </span>
                          )}
                          {saved && onlyTrackIsCommentary && (
                            <span className="flex max-w-64 items-start gap-1 text-xs text-accent-foreground">
                              <Headphones className="mt-0.5 size-3 shrink-0" aria-hidden />
                              This title sounds like a commentary{r.role === 'extra' ? '' : ': save it as a bonus feature'}.
                            </span>
                          )}
                        </div>
                      </TableCell>
                      {type === 'tv' && (
                        <TableCell>
                          {r.role === 'episode' && (
                            <div className="flex items-center gap-1 tabular-nums">
                              <span className="text-xs font-medium text-muted-foreground">S{String(season).padStart(2, '0')}E</span>
                              <Input
                                type="number"
                                min={1}
                                value={epNo}
                                onChange={(e) => setRow(r.rel, { episode: Number(e.target.value) })}
                                className="h-8 w-16 px-2"
                                title="Episode number"
                                aria-label={`Episode number of ${r.rel}`}
                              />
                              <Button size="icon-sm" variant="ghost" disabled={epIndex === 0} onClick={() => move(r.rel, -1)} title="Earlier episode" aria-label="Earlier episode">
                                <ChevronUp />
                              </Button>
                              <Button
                                size="icon-sm"
                                variant="ghost"
                                disabled={epIndex === episodeRows.length - 1}
                                onClick={() => move(r.rel, 1)}
                                title="Later episode"
                                aria-label="Later episode"
                              >
                                <ChevronDown />
                              </Button>
                            </div>
                          )}
                        </TableCell>
                      )}
                      <TableCell className="pr-5">
                        {(r.role === 'extra' || r.role === 'episode') && (
                          <Input
                            value={r.name}
                            aria-label={`Name for ${r.rel}`}
                            onChange={(e) => setRow(r.rel, { name: e.target.value, commentaryFor: undefined })} // a typed name is used as it is
                            placeholder={r.role === 'episode' ? episodeNames[epNo] || 'Episode name' : (r.rel.split('/').pop() ?? '').replace(/\.[^.]+$/, '')}
                            className="h-8 w-full min-w-80"
                          />
                        )}
                      </TableCell>
                    </TableRow>
                    {open && (
                      <TableRow className="bg-muted/30 hover:bg-muted/30">
                        <TableCell colSpan={type === 'tv' ? 7 : 6} className="px-5 pt-0 pb-4 whitespace-normal">
                          <div className="flex animate-in flex-col gap-3 rounded-lg border bg-card p-4 shadow-xs fade-in slide-in-from-top-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <AudioLines className="size-4 text-primary" aria-hidden />
                              <strong className="min-w-0 text-sm break-all">Audio tracks to keep in {r.rel}</strong>
                              <span className="flex-1" />
                              <Button type="button" size="sm" variant="outline" disabled={!r.audio && commentary.length === 0} onClick={() => setRow(r.rel, { audio: undefined, commentary: [] })}>
                                Keep all
                              </Button>
                              <Button type="button" size="sm" onClick={() => setAudioFor(null)}>
                                <Check />
                                Done
                              </Button>
                            </div>
                            {list === undefined && (
                              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                                <Spinner />
                                Reading the audio tracks…
                              </p>
                            )}
                            {list === 'error' && (
                              <div className="flex flex-wrap items-center gap-2">
                                <ErrorText>Couldn't read this title's audio tracks.</ErrorText>
                                <Button type="button" size="xs" variant="outline" onClick={() => loadTracks(r.rel)}>
                                  Try again
                                </Button>
                              </div>
                            )}
                            {Array.isArray(list) && list.length === 0 && <p className="text-sm text-muted-foreground">This title has no audio tracks.</p>}
                            {Array.isArray(list) && list.length > 0 && (
                              <ul className="divide-y rounded-md border">
                                {list.map((t) => {
                                  const choice = trackChoice(r, t.index)
                                  const found = check?.tracks.find((c) => c.track === t.index)
                                  const verdict = found ? verdictText(found) : ''
                                  return (
                                    <li key={t.index} className={cn('flex flex-wrap items-center gap-2 px-3 py-2 transition-colors', choice === 'drop' ? 'bg-muted/50 text-muted-foreground' : 'bg-card')}>
                                      <span className="min-w-0 flex-1 text-sm">
                                        <span className="font-medium">Audio {t.index + 1}:</span> {t.label}
                                        {verdict && (
                                          <Badge variant={found?.commentary ? 'secondary' : 'outline'} className="ml-2 align-middle font-normal" title={found?.model?.evidence || undefined}>
                                            {verdict}
                                          </Badge>
                                        )}
                                      </span>
                                      <Button type="button" size="xs" variant="ghost" title="Play this title with this audio track" onClick={() => setWatch({ rel: r.rel, start: 0, audio: t.index })}>
                                        <Headphones />
                                        Listen
                                      </Button>
                                      {list.length > 1 && (
                                        <>
                                          <NativeSelect
                                            size="sm"
                                            aria-label={`What to do with audio ${t.index + 1} of ${r.rel}`}
                                            value={choice}
                                            onChange={(e) => setTrack(r, t.index, e.target.value as TrackChoice, list.length)}
                                          >
                                            <NativeSelectOption value="keep">Keep in this file</NativeSelectOption>
                                            {!fromLibrary && <NativeSelectOption value="commentary">Save on its own (commentary)</NativeSelectOption>}
                                            <NativeSelectOption value="drop">Leave out</NativeSelectOption>
                                          </NativeSelect>
                                          <Button
                                            type="button"
                                            size="xs"
                                            variant="outline"
                                            disabled={r.audio?.length === 1 && r.audio[0] === t.index && commentary.length === 0}
                                            onClick={() => setRow(r.rel, { audio: [t.index], commentary: [] })}
                                          >
                                            Only this one
                                          </Button>
                                        </>
                                      )}
                                    </li>
                                  )
                                })}
                              </ul>
                            )}
                            {check?.modelError && <p className="text-xs text-warning">{check.modelError}</p>}
                            <p className="text-xs text-muted-foreground">
                              The saved file keeps the video, subtitles and chapters with only the tracks kept in it, and the first one plays by default.
                              {!fromLibrary && ' A commentary saved on its own is a copy of the title with only that track, in its bonus-feature folder.'}{' '}
                              Nothing is re-encoded, so it takes about as long as copying the file.
                              {fromLibrary && ' The file on the NAS is rewritten: the other tracks are removed from it.'}
                            </p>
                          </div>
                        </TableCell>
                      </TableRow>
                    )}
                  </Fragment>
                )
              })}
            </TableBody>
          </Table>
          {type === 'tv' && <p className="px-5 text-sm text-muted-foreground">Check the order against the episode list: disc order is usually, but not always, episode order.</p>}
        </Section>

        {type === 'tv' && (
          <NasPanel
            show={target.data?.show ?? null}
            loading={target.loading}
            error={target.error}
            season={season}
            moves={plan?.moves ?? []}
            tmdb={episodes.data ?? []}
            folder={plan?.folder ?? null}
          />
        )}

        <Section step={5} title="Will be saved as" bodyClassName="flex flex-col gap-3">
          {preview.error && <ErrorText>{preview.error}</ErrorText>}
          {!plan && !preview.error && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Spinner />
              Working out the new file names…
            </p>
          )}
          {plan && (
            <>
              {plan.errors.map((e) => (
                <Notice key={e} tone="bad">
                  {e}
                </Notice>
              ))}
              {preview.data!.problems.map((p) => (
                <Notice key={p} tone="bad">
                  {p}
                </Notice>
              ))}
              {preview.data!.conflicts.length > 0 && <Notice tone="bad">Already on the NAS (nothing will be overwritten): {preview.data!.conflicts.join(', ')}</Notice>}
              {plan.moves.length > 0 && (
                <div className="space-y-0.5 overflow-x-auto rounded-lg border bg-muted/50 p-3 font-mono text-[0.8rem] leading-relaxed">
                  {plan.moves.map((m) => {
                    const clash = clashes.has(destKey(m.dest))
                    const onNas = onNasDests.has(destKey(m.dest))
                    const problem = clash ? 'same name as another title' : onNas ? 'already on the NAS' : null
                    return (
                      <div
                        key={m.dest}
                        data-problem={problem ?? undefined}
                        className={cn('-mx-1.5 flex flex-wrap items-baseline gap-x-2 rounded px-1.5', problem && 'bg-destructive/15')}
                      >
                        <span className={cn(problem ? 'font-medium text-foreground' : 'text-muted-foreground')}>{m.rel}</span>
                        <ArrowRight className={cn('size-3.5 shrink-0 self-center', problem ? 'text-destructive' : 'text-primary')} aria-label="to" />
                        <span className={cn('font-medium break-all', problem && 'text-destructive')}>
                          {type === 'movie' ? 'movies' : 'tv'}/{m.dest}
                        </span>
                        {m.audio && (
                          <span className="text-xs text-accent-foreground">
                            ({m.copy ? 'commentary: ' : ''}audio {m.audio.length === 1 ? 'track' : 'tracks'} {m.audio.map((a) => a + 1).join(', ')} only)
                          </span>
                        )}
                        {problem && (
                          <span className="inline-flex items-center gap-1 self-center font-sans text-xs font-medium text-destructive">
                            <CircleAlert className="size-3.5" aria-hidden />
                            {problem}
                          </span>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
              {plan.reject.length > 0 && (
                <p className="flex items-start gap-2 text-sm text-muted-foreground">
                  <Ban className="mt-0.5 size-4 shrink-0" aria-hidden />
                  <span>
                    Moved to Rejected: <Mono>{plan.reject.join(', ')}</Mono>
                  </span>
                </p>
              )}
            </>
          )}
        </Section>

        <div data-action-bar className="sticky bottom-4 z-20 flex flex-wrap items-center gap-x-4 gap-y-3 rounded-xl border bg-card/90 p-3 pl-4 shadow-lg backdrop-blur-lg supports-[backdrop-filter]:bg-card/80">
          <div className="flex min-w-0 flex-1 basis-64 flex-col gap-1">
            <div
              role="status"
              className={cn(
                'flex items-start gap-2 text-sm font-medium',
                status.tone === 'ok' && 'text-success',
                status.tone === 'bad' && 'text-destructive',
                status.tone === 'warn' && 'text-warning',
                status.tone === 'wait' && 'text-muted-foreground',
              )}
            >
              {status.tone === 'ok' && <CircleCheck className="mt-0.5 size-4 shrink-0" aria-hidden />}
              {(status.tone === 'bad' || status.tone === 'warn') && <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />}
              {status.tone === 'wait' && <Spinner className="mt-0.5 shrink-0" />}
              <span>{status.text}</span>
            </div>
            {error && <ErrorText>{error}</ErrorText>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="ghost" disabled={!!busy} onClick={() => done()}>
              {fromLibrary ? 'Cancel' : 'Skip for now'}
            </Button>
            {!fromLibrary && (
              <Button variant="outline" className="border-destructive/40 text-destructive hover:bg-danger-soft hover:text-destructive" disabled={!!busy} onClick={reject}>
                <Ban />
                Reject rip
              </Button>
            )}
            <Button size="lg" disabled={!canSave} onClick={save}>
              {busy === 'save' ? <Spinner /> : <Save />}
              {busy === 'save' ? 'Saving…' : fromLibrary ? 'Rename on NAS' : 'Save to NAS'}
            </Button>
          </div>
        </div>
      </div>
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
