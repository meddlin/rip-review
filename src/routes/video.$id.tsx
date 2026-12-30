import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createFileRoute, useRouter } from '@tanstack/react-router'
import {
  ArrowRight,
  AudioLines,
  Ban,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  ChevronUp,
  CircleAlert,
  CircleCheck,
  Database,
  Disc3,
  Film,
  FolderOpen,
  Headphones,
  Info,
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
import { EXTRA_FOLDERS, formatClock, formatLength, formatSize, shortTitleNames, splitAtEpisode, type ExtraFolder, type VideoRole } from '~/lib/media'
import { sameEpisodeName, seasonOverview, type EpisodeLine } from '~/lib/nas'
import { isConfident, type DiscMatch } from '~/lib/discdb'
import { clashingDests, destKey, type PlanFile } from '~/lib/plan'
import { cn } from '~/lib/utils'
import { partInDiscLabel, unlabelledCopies, versionOf } from '~/lib/versions'
import { VideoPlayer, darkButton } from '~/components/VideoPlayer'
import { EpisodeChip, nasDescription, SeasonSummary, ShowExtras } from '~/components/NasSeason'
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

/** What a title is, in a row of the titles table. */
const ROLE_SHORT: Record<VideoRole, string> = { main: 'Main feature', episode: 'Episode', extra: 'Bonus feature', playall: 'Play all', ignore: 'Not wanted' }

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

/**
 * A file on the NAS in a narrow column: the show's name and "S01E17" give way first, so the episode's own
 * name stays readable ("…S01E17 - The Northern Air Temple.mkv"). The whole name is in the tooltip.
 */
function NasFileName({ name }: { name: string }) {
  const parts = splitAtEpisode(name)
  return (
    <div className="flex min-w-0 font-mono text-xs" title={name}>
      {parts ? (
        <>
          <span className="min-w-[2ch] truncate whitespace-pre text-muted-foreground">{parts[0]}</span>
          <span className="max-w-[calc(100%-2ch)] shrink-0 truncate">{parts[1]}</span>
        </>
      ) : (
        <span className="min-w-0 truncate">{name}</span>
      )}
    </div>
  )
}

/** The arrow that opens a row of the titles table. The whole row opens it too; this is the keyboard's way in. */
function OpenButton({ open, label, onClick }: { open: boolean; label: string; onClick: () => void }) {
  return (
    <Button
      type="button"
      size="icon-sm"
      variant="ghost"
      aria-expanded={open}
      aria-label={`${open ? 'Close' : 'Open'} ${label}`}
      onClick={(e) => {
        e.stopPropagation()
        onClick()
      }}
    >
      <ChevronRight className={cn('transition-transform', open && 'rotate-90')} />
    </Button>
  )
}

/**
 * An episode number, applied on Enter or on leaving the box rather than at each keystroke: the title moves to
 * its episode's row in the table, and typing "17" shouldn't send it to E01 on the way. Esc puts it back.
 */
function EpisodeNumber({ value, onChange, label }: { value: number; onChange: (n: number) => void; label: string }) {
  const [draft, setDraft] = useState<string | null>(null)
  const ref = useRef<HTMLInputElement>(null)
  const apply = (follow: boolean) => {
    if (draft === null) return
    setDraft(null)
    const n = Number(draft)
    if (draft.trim() === '' || !Number.isInteger(n) || n === value) return
    onChange(n)
    // Keep the box in sight once its row has moved
    if (follow) requestAnimationFrame(() => ref.current?.scrollIntoView({ block: 'center', behavior: 'smooth' }))
  }
  return (
    <Input
      ref={ref}
      type="number"
      min={1}
      value={draft ?? value}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => apply(false)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          apply(true)
        } else if (e.key === 'Escape') setDraft(null)
      }}
      className="h-8 w-16 px-2"
      title="Episode number (Enter to apply)"
      aria-label={label}
    />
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
  const [part, setPart] = useState<number | null>(null) // a movie split over several discs: which part this is
  const [existingLabel, setExistingLabel] = useState('') // for the copy on the NAS that has no version label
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
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set()) // titles open in the titles table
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
    part,
    existingLabel,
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
  const dupeUnresolved = type === 'movie' && dupes.length > 0 && !versionLabel.trim() && !part && !keepSeparate
  // The copy on the NAS that a version label or part is saved next to, when it has no label of its own
  const unlabelled = type === 'movie' && dupes[0] && (versionLabel.trim() || part) ? unlabelledCopies(dupes[0].files, dupes[0].name) : []
  const discPart = type === 'movie' && !fromLibrary ? partInDiscLabel(rip.label) : null
  // Reviewing files one movie folder holds: this page files a single main feature
  const severalVersions = fromLibrary && type === 'movie' && rip.files.filter((f) => !f.rel.includes('/') && versionOf(f.rel, rip.name)).length > 1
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


  // ---- The titles table: for TV, a row per episode of the season (on the NAS, from this disc, or both),
  // then this disc's other titles; for a movie, a row per title. A row opens to check its title. ----
  const byRel = new Map(rows.map((r) => [r.rel, r]))
  const shortNames = useMemo(() => shortTitleNames(rip.files.map((f) => f.rel)), [rip.files])
  /** Open the titles if none of them is, otherwise close them (an episode's row can hold more than one). */
  const toggle = (rels: string[]) =>
    setOpened((o) => {
      const next = new Set(o)
      const close = rels.some((r) => next.has(r))
      for (const r of rels) {
        if (close) next.delete(r)
        else next.add(r)
      }
      return next
    })
  /** After a change that moves a title to another row, bring it back into view. */
  const follow = (el: Element, block: ScrollLogicalPosition = 'nearest') => requestAnimationFrame(() => el.scrollIntoView({ block, behavior: 'smooth' }))
  const tmdbEpisodeList = episodes.data ?? []
  const seasonLines: EpisodeLine[] =
    type === 'tv'
      ? seasonOverview({ season, show: target.data?.show ?? null, incoming: episodeRows.map((r) => ({ rel: r.rel, episode: episodeNumber(r) })), tmdb: tmdbEpisodeList })
      : []
  const placed = new Set(seasonLines.flatMap((l) => l.incoming))
  // An episode without a usable number (0, say) isn't on any line, so it's listed with the other titles
  const otherRows = type === 'tv' ? rows.filter((r) => !placed.has(r.rel)) : rows
  const tableCols = type === 'tv' ? 5 : 4

  /** A title in one line: its middle frame, its file name (without the disc label), its length, and signs of what was found. */
  const titleLine = (r: Row) => {
    const check = checkOf(r.rel)
    const commentary = commentaryOf(r)
    const companion = r.role === 'episode' ? rows.find((x) => x.role === 'extra' && x.commentaryFor === episodeNumber(r)) : undefined
    const unwanted = !SAVED_ROLES.includes(r.role)
    return (
      <div key={r.rel} className="flex min-w-0 items-center gap-2.5">
        <button
          type="button"
          title="Show larger"
          className={cn(
            'hidden shrink-0 cursor-zoom-in overflow-hidden rounded leading-none ring-primary ring-offset-1 ring-offset-card transition-all hover:ring-2 focus-visible:ring-2 focus-visible:outline-none lg:block',
            unwanted && 'opacity-50 hover:opacity-100',
          )}
          onClick={(e) => {
            e.stopPropagation()
            setZoom({ rel: r.rel, frame: 1 })
          }}
        >
          <img className="aspect-video w-16 max-w-none bg-black object-cover" loading="lazy" alt={`${r.rel}, middle frame`} src={thumbUrl(rip.id, r, FRAMES[1])} />
        </button>
        <span className="min-w-12 truncate font-mono text-[0.82rem]" title={r.rel}>
          {shortNames.get(r.rel) ?? r.rel}
        </span>
        <span className="shrink-0 tabular-nums text-muted-foreground" title={formatClock(r.length)}>
          {formatLength(r.length)}
        </span>
        {checking === r.rel && (
          <span title="Listening for commentaries…" className="shrink-0">
            <Spinner className="size-3.5 text-muted-foreground" />
          </span>
        )}
        {r.note && (
          <span title={r.note} className="shrink-0 text-muted-foreground">
            <Info className="size-3.5" aria-label="Note from TheDiscDB" />
          </span>
        )}
        {r.audio && SAVED_ROLES.includes(r.role) && (
          <span title={audioSummary(r.audio, check?.tracks.length ?? null, commentary)} className="shrink-0 text-accent-foreground">
            <AudioLines className="size-3.5" aria-label="Only some audio tracks kept" />
          </span>
        )}
        {SAVED_ROLES.includes(r.role) && (commentary.length > 0 || companion) && (
          <Badge
            variant="secondary"
            className="shrink-0 gap-1 font-normal"
            title={
              companion
                ? `Its commentary version (${shortNames.get(companion.rel) ?? companion.rel}) is saved as a bonus feature`
                : `Audio ${commentary.map((t) => t + 1).join(', ')}: saved as a bonus feature of its own`
            }
          >
            <Headphones />
            <span className="hidden xl:inline">+ commentary</span>
          </Badge>
        )}
      </div>
    )
  }

  /** Everything about one title, shown when its row is open: frames, what it is, episode, name and audio. */
  const titleEditor = (r: Row) => {
    const epIndex = episodeRows.findIndex((e) => e.rel === r.rel)
    const epNo = r.role === 'episode' ? episodeNumber(r) : 0
    const saved = SAVED_ROLES.includes(r.role)
    const list = tracks[r.rel]
    const audioOpen = audioFor === r.rel && saved
    const check = checkOf(r.rel)
    const commentary = commentaryOf(r)
    const trackCount = Array.isArray(list) ? list.length : (check?.tracks.length ?? null)
    const onlyTrackIsCommentary = check?.tracks.length === 1 && check.tracks[0].commentary
    return (
      <div data-title-editor={r.rel} className="flex animate-in flex-wrap gap-x-5 gap-y-4 rounded-lg border bg-card p-4 shadow-xs fade-in slide-in-from-top-1">
        <div className={cn('flex shrink-0 gap-1.5 self-start transition-opacity', !saved && 'opacity-50 hover:opacity-100')}>
          {FRAMES.map((p, i) => (
            <button
              key={p}
              type="button"
              title="Show larger"
              className="cursor-zoom-in overflow-hidden rounded-md leading-none ring-primary ring-offset-2 ring-offset-card transition-all hover:ring-2 focus-visible:ring-2 focus-visible:outline-none"
              onClick={() => setZoom({ rel: r.rel, frame: i })}
            >
              <img className="aspect-video w-28 max-w-none bg-black object-cover xl:w-36" loading="lazy" alt={`${r.rel}, frame ${i + 1}`} src={thumbUrl(rip.id, r, p)} />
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

        <div className="flex min-w-72 flex-1 flex-col gap-3">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
            <Mono className="text-foreground">{r.rel}</Mono>
            <span className="text-sm text-muted-foreground tabular-nums" title={formatClock(r.length)}>
              {formatLength(r.length)} · {formatSize(r.size)}
            </span>
          </div>
          {r.note && (
            <p className="flex items-start gap-1.5 text-xs text-warning">
              <CircleAlert className="mt-0.5 size-3 shrink-0" aria-hidden />
              {r.note}
            </p>
          )}
          <div className="flex flex-wrap items-end gap-3">
            <Field label="What is it?" className="w-52">
              <NativeSelect
                size="sm"
                aria-label={`What ${r.rel} is`}
                value={r.role}
                onChange={(e) => {
                  setRow(r.rel, { role: e.target.value as VideoRole })
                  follow(e.target, 'center') // an episode moves to its row, and back to the other titles
                }}
                className="w-full"
              >
                {ROLE_OPTIONS[type].map((o) => (
                  <NativeSelectOption key={o.value} value={o.value}>
                    {o.label}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
            {r.role === 'extra' && (
              <Field label="Folder" className="w-52">
                <NativeSelect
                  size="sm"
                  aria-label={`Bonus feature folder for ${r.rel}`}
                  value={r.extraFolder}
                  onChange={(e) => setRow(r.rel, { extraFolder: e.target.value as ExtraFolder })}
                  className="w-full font-mono text-xs"
                >
                  {EXTRA_FOLDERS.map((f) => (
                    <NativeSelectOption key={f} value={f}>
                      {f}/
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </Field>
            )}
            {type === 'tv' && r.role === 'episode' && (
              <div className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-muted-foreground">Episode</span>
                <div className="flex items-center gap-1 tabular-nums">
                  <span className="text-xs font-medium text-muted-foreground">S{String(season).padStart(2, '0')}E</span>
                  <EpisodeNumber value={epNo} onChange={(n) => setRow(r.rel, { episode: n })} label={`Episode number of ${r.rel}`} />
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    disabled={epIndex === 0}
                    onClick={(e) => {
                      move(r.rel, -1)
                      follow(e.currentTarget)
                    }}
                    title="Earlier episode"
                    aria-label="Earlier episode"
                  >
                    <ChevronUp />
                  </Button>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    disabled={epIndex === episodeRows.length - 1}
                    onClick={(e) => {
                      move(r.rel, 1)
                      follow(e.currentTarget)
                    }}
                    title="Later episode"
                    aria-label="Later episode"
                  >
                    <ChevronDown />
                  </Button>
                </div>
              </div>
            )}
            {(r.role === 'extra' || r.role === 'episode') && (
              <Field label="Name" className="min-w-60 flex-1">
                <Input
                  value={r.name}
                  aria-label={`Name for ${r.rel}`}
                  onChange={(e) => setRow(r.rel, { name: e.target.value, commentaryFor: undefined })} // a typed name is used as it is
                  placeholder={r.role === 'episode' ? episodeNames[epNo] || 'Episode name' : (r.rel.split('/').pop() ?? '').replace(/\.[^.]+$/, '')}
                  className="h-8 w-full"
                />
              </Field>
            )}
          </div>
          {saved && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <Button
                type="button"
                size="xs"
                variant={r.audio ? 'secondary' : 'outline'}
                className={cn(r.audio && 'bg-accent text-accent-foreground')}
                aria-expanded={audioFor === r.rel}
                title="Choose which audio tracks the saved file keeps"
                onClick={() => toggleAudioList(r.rel)}
              >
                <AudioLines />
                {audioSummary(r.audio, trackCount, commentary)}
                <ChevronDown className={cn('transition-transform', audioFor === r.rel && 'rotate-180')} />
              </Button>
              {checking === r.rel && (
                <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Spinner className="size-3" />
                  Listening for commentaries…
                </span>
              )}
              {commentary.length > 0 && (
                <span className="flex items-start gap-1 text-xs text-accent-foreground">
                  <Headphones className="mt-0.5 size-3 shrink-0" aria-hidden />
                  {commentary.length === 1 ? `Audio ${commentary[0] + 1} is a commentary` : `Audio ${commentary.map((t) => t + 1).join(', ')} are commentaries`}: saved as{' '}
                  {commentary.length === 1 ? 'its own bonus feature' : 'bonus features of their own'}.
                </span>
              )}
              {onlyTrackIsCommentary && (
                <span className="flex items-start gap-1 text-xs text-accent-foreground">
                  <Headphones className="mt-0.5 size-3 shrink-0" aria-hidden />
                  This title sounds like a commentary{r.role === 'extra' ? '' : ': save it as a bonus feature'}.
                </span>
              )}
            </div>
          )}
        </div>

        {audioOpen && (
          <div className="flex basis-full animate-in flex-col gap-3 rounded-lg border bg-muted/30 p-4 fade-in slide-in-from-top-1">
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
        )}
      </div>
    )
  }

  /**
   * An episode's name: TMDb's, and this disc's name for its title when that's a different one, or TMDb's name
   * for another episode (both signs that the number is off).
   */
  const episodeName = (l: EpisodeLine, titles: Row[]) => {
    const discNames = titles.map((t) => t.name.trim()).filter(Boolean)
    const shown = l.name || discNames[0] || null
    const hints = discNames.flatMap((n) => {
      const differs = !shown || !sameEpisodeName(n, shown)
      const elsewhere = tmdbEpisodeList.find((e) => e.number !== l.episode && sameEpisodeName(e.name, n))
      const tag = elsewhere && `E${String(elsewhere.number).padStart(2, '0')} on TMDb`
      if (differs) return [`This disc: ${n}${tag ? ` (${tag})` : ''}`]
      return tag ? [`TMDb has this name as ${tag.replace(' on TMDb', '')}`] : []
    })
    return (
      <div className="min-w-0">
        <div className="line-clamp-2 whitespace-normal" title={shown ?? undefined}>
          {shown ?? <span className="text-muted-foreground">—</span>}
        </div>
        {hints.map((h) => (
          <div key={h} className="text-xs whitespace-normal text-warning" title="Check the episode number">
            {h}
          </div>
        ))}
      </div>
    )
  }

  const editorRow = (r: Row) => (
    <TableRow key={`title:${r.rel}`} className="bg-muted/30 hover:bg-muted/30">
      <TableCell colSpan={tableCols} className="px-4 pt-1 pb-4 whitespace-normal">
        {titleEditor(r)}
      </TableCell>
    </TableRow>
  )

  // One flat list of rows, keyed, so a title that moves to another row (a new episode number, or no longer an
  // episode) keeps its open editor and the focus in it
  const tableRows: ReactNode[] = []
  if (type === 'tv') {
    if (!seasonLines.length && !target.loading) {
      tableRows.push(
        <TableRow key="no-episodes" className="hover:bg-transparent">
          <TableCell colSpan={tableCols} className="px-5 py-4 whitespace-normal text-muted-foreground">
            No episodes yet: open a title below and set it to "Episode".
          </TableCell>
        </TableRow>,
      )
    }
    for (const l of seasonLines) {
      const titles = l.incoming.map((rel) => byRel.get(rel)).filter((r): r is Row => !!r)
      const open = titles.some((t) => opened.has(t.rel))
      tableRows.push(
        <TableRow
          key={`episode:${l.episode}`}
          id={`episode-${l.episode}`}
          data-status={l.status}
          className={cn(
            'scroll-mt-24',
            titles.length ? 'cursor-pointer' : 'hover:bg-transparent',
            l.status === 'both' && 'bg-danger-soft/60 hover:bg-danger-soft',
            l.status === 'missing' && 'text-muted-foreground',
          )}
          onClick={titles.length ? () => toggle(l.incoming) : undefined}
        >
          <TableCell className="pr-0 pl-4">{titles.length > 0 && <OpenButton open={open} label={`E${String(l.episode).padStart(2, '0')}`} onClick={() => toggle(l.incoming)} />}</TableCell>
          <TableCell>
            <EpisodeChip line={l} />
          </TableCell>
          <TableCell>{episodeName(l, titles)}</TableCell>
          <TableCell>
            {l.nas.length ? (
              l.nas.map((f) => <NasFileName key={f} name={f} />)
            ) : (
              <span className="text-muted-foreground">—</span>
            )}
          </TableCell>
          <TableCell className="pr-5">{titles.length ? <div className="flex flex-col gap-1">{titles.map(titleLine)}</div> : <span className="text-muted-foreground">—</span>}</TableCell>
        </TableRow>,
      )
      for (const t of titles) if (opened.has(t.rel)) tableRows.push(editorRow(t))
    }
    if (otherRows.length) {
      tableRows.push(
        <TableRow key="others:title" className="border-t-2 hover:bg-transparent">
          <TableHead colSpan={tableCols} className="h-auto px-5 pt-5 pb-1 text-sm font-semibold">
            Other titles on this disc <span className="ml-1 font-normal text-muted-foreground tabular-nums">{otherRows.length}</span>
          </TableHead>
        </TableRow>,
        <TableRow key="others:columns" className="hover:bg-transparent">
          <TableHead />
          <TableHead className="text-muted-foreground">What is it?</TableHead>
          <TableHead colSpan={2} className="text-muted-foreground">
            Name
          </TableHead>
          <TableHead className="pr-5 text-muted-foreground">From this disc</TableHead>
        </TableRow>,
      )
    }
  }
  for (const r of otherRows) {
    const open = opened.has(r.rel)
    const unwanted = !SAVED_ROLES.includes(r.role)
    tableRows.push(
      <TableRow key={`row:${r.rel}`} className={cn('cursor-pointer', unwanted && 'text-muted-foreground')} onClick={() => toggle([r.rel])}>
        <TableCell className="pr-0 pl-4">
          <OpenButton open={open} label={shortNames.get(r.rel) ?? r.rel} onClick={() => toggle([r.rel])} />
        </TableCell>
        <TableCell>
          <div className="truncate">{ROLE_SHORT[r.role]}</div>
          {r.role === 'extra' && <div className="truncate font-mono text-xs text-muted-foreground">{r.extraFolder}/</div>}
          {r.role === 'episode' && type === 'tv' && <div className="text-xs text-destructive">no episode number</div>}
        </TableCell>
        <TableCell colSpan={type === 'tv' ? 2 : 1}>
          <div className="truncate" title={r.name || undefined}>
            {r.role === 'extra' && r.commentaryFor !== undefined ? (
              <span className="text-muted-foreground">Commentary for E{String(r.commentaryFor).padStart(2, '0')}</span>
            ) : (r.role === 'extra' || r.role === 'episode') && r.name.trim() ? (
              r.name
            ) : r.role === 'extra' ? (
              <span className="text-muted-foreground italic">keeps its file name</span>
            ) : (
              <span className="text-muted-foreground">—</span>
            )}
          </div>
        </TableCell>
        <TableCell className="pr-5">{titleLine(r)}</TableCell>
      </TableRow>,
    )
    if (open) tableRows.push(editorRow(r))
  }
  const discViewerHint = session.config.discViewerPort > 0 && !fromLibrary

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
        {severalVersions && (
          <Notice tone="warn" title="This folder holds several versions or parts of the movie">
            This page files one main feature: the others would be moved out of Jellyfin's version list. To change the movie's name, use Edit on the Library page instead.
          </Notice>
        )}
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
                ? `Reject this rip if it's the same disc. To keep both, give it a version label (e.g. "4K" or "Director's Cut"): it's saved next to the existing copy and Jellyfin shows both as versions of one movie. If it's another disc of the same movie, choose its part under "Split over discs".`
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
                  {type === 'movie' && (
                    <Field label="Split over discs" className="w-36">
                      <NativeSelect value={part ?? ''} onChange={(e) => setPart(Number(e.target.value) || null)}>
                        <NativeSelectOption value="">Whole movie</NativeSelectOption>
                        {[1, 2, 3, 4].map((n) => (
                          <NativeSelectOption key={n} value={n}>
                            Part {n}
                          </NativeSelectOption>
                        ))}
                      </NativeSelect>
                    </Field>
                  )}
                </div>
                {discPart !== null && part === null && (
                  <p className="text-xs text-muted-foreground">
                    The disc label ends in part {discPart}. If the movie itself is split over several discs, choose this disc's part above.
                  </p>
                )}
                {unlabelled.length > 0 && (
                  <Field
                    label={`Label for the copy on the NAS${part ? '' : ' (optional)'}`}
                    hint={
                      part
                        ? `${unlabelled.join(', ')} is renamed with it. Without a label on that copy, Jellyfin plays only the first part of this one.`
                        : `${unlabelled.join(', ')} is renamed with it, so Jellyfin's version list shows a name for both.`
                    }
                  >
                    <Input value={existingLabel} onChange={(e) => setExistingLabel(e.target.value)} placeholder="Theatrical" />
                  </Field>
                )}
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

        <Section
          step={4}
          title="Titles on the disc"
          description={
            type === 'tv'
              ? nasDescription({ show: target.data?.show ?? null, loading: target.loading, error: target.error, folder: plan?.folder ?? null })
              : 'Click a title to check it: its frames, what it is, its name and its audio.'
          }
          actions={
            <Button type="button" size="sm" variant="ghost" onClick={() => setOpened(opened.size ? new Set() : new Set(rows.map((r) => r.rel)))}>
              {opened.size ? <ChevronsDownUp /> : <ChevronsUpDown />}
              {opened.size ? 'Close all' : 'Open all'}
            </Button>
          }
          data-titles
          bodyClassName="flex flex-col gap-4 p-0 pb-4"
        >
          {(discViewerHint || type === 'tv') && (
            <div className="flex flex-col gap-4 px-5 pt-4">
              {discViewerHint && (
                <Notice tone="info">
                  Not sure which file is which? Put the disc back in the drive and open the{' '}
                  <ExternalLink port={session.config.discViewerPort} label="disc viewer" className="text-current" />: pick an item in the disc's menu, then find the file with
                  the same length here (hover a length for the exact time).
                </Notice>
              )}
              {type === 'tv' && (
                <SeasonSummary
                  lines={seasonLines}
                  season={season}
                  tmdbCount={tmdbEpisodeList.length}
                  loading={target.loading}
                  error={target.error}
                  onPick={(l) => {
                    setOpened((o) => new Set([...o, ...l.incoming]))
                    requestAnimationFrame(() => document.getElementById(`episode-${l.episode}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }))
                  }}
                />
              )}
            </div>
          )}
          <Table className="table-fixed">
            <colgroup>
              <col className="w-14" />
              <col className={type === 'tv' ? 'w-32' : 'w-40'} />
              <col className={type === 'tv' ? 'w-[20%]' : ''} />
              {type === 'tv' && <col />}
              <col className={type === 'tv' ? 'w-[30%]' : 'w-[45%]'} />
            </colgroup>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead />
                {type === 'tv' ? (
                  <>
                    <TableHead>Episode</TableHead>
                    <TableHead>{tmdbEpisodeList.length ? 'Name (TMDb)' : 'Name'}</TableHead>
                    <TableHead>On the NAS</TableHead>
                    <TableHead className="pr-5">From this disc</TableHead>
                  </>
                ) : (
                  <>
                    <TableHead>What is it?</TableHead>
                    <TableHead>Name</TableHead>
                    <TableHead className="pr-5">File</TableHead>
                  </>
                )}
              </TableRow>
            </TableHeader>
            <TableBody>{tableRows}</TableBody>
          </Table>
          {type === 'tv' && (
            <div className="flex flex-col gap-3 px-5">
              <ShowExtras show={target.data?.show ?? null} season={season} moves={plan?.moves ?? []} />
              <p className="text-sm text-muted-foreground">Disc order is usually, but not always, episode order: check each title's frames against its episode.</p>
            </div>
          )}
        </Section>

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
              {plan.warnings.map((w) => (
                <Notice key={w} tone="warn">
                  {w}
                </Notice>
              ))}
              {plan.moves.length > 0 && (
                <div className="space-y-0.5 overflow-x-auto rounded-lg border bg-muted/50 p-3 font-mono text-[0.8rem] leading-relaxed">
                  {plan.moves.map((m) => {
                    const clash = clashes.has(destKey(m.dest))
                    const onNas = onNasDests.has(destKey(m.dest))
                    const problem = clash ? 'same name as another title' : onNas ? 'already on the NAS' : null
                    return (
                      <div
                        key={`${m.rel}>${m.dest}`} // two titles can clash on one destination: that's what's marked here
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
              {plan.renames.length > 0 && (
                <div className="flex flex-col gap-1 text-sm text-muted-foreground">
                  <p>Renamed on the NAS, in {plan.folder}/, so Jellyfin lists every version under one movie:</p>
                  <div className="space-y-0.5 rounded-lg border bg-muted/50 p-3 font-mono text-[0.8rem] leading-relaxed">
                    {plan.renames.map((r) => (
                      <div key={r.from} className="flex flex-wrap items-baseline gap-x-2">
                        <span className="break-all">{r.from}</span>
                        <ArrowRight className="size-3.5 shrink-0 self-center text-primary" aria-label="to" />
                        <span className="font-medium break-all text-foreground">{r.to}</span>
                      </div>
                    ))}
                  </div>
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
