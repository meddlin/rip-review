import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link, createFileRoute } from '@tanstack/react-router'
import { Check, Disc3, Download, ListChecks, ListPlus, Pencil, Plus, ScanBarcode, Search, Trash2, X } from 'lucide-react'
import { ScanPanel } from '~/components/ScanPanel'
import { EmptyState, ErrorText, Field, Notice, PageHeader, Section, Segmented } from '~/components/app'
import { Badge } from '~/components/ui/badge'
import { Button } from '~/components/ui/button'
import { Input } from '~/components/ui/input'
import { NativeSelect, NativeSelectOption } from '~/components/ui/native-select'
import { Textarea } from '~/components/ui/textarea'
import { useAction, useAsync } from '~/lib/hooks'
import {
  COMMON_ISSUES,
  FORMAT_LABEL,
  STATUS_LABEL,
  TRACKER_FORMATS,
  TRACKER_STATUSES,
  displayName,
  filterTracker,
  libraryLookup,
  parseBulkTitles,
  trackerCsv,
  trackerSummary,
  type LibraryMatch,
  type TrackerInput,
  type TrackerItem,
  type TrackerKind,
  type TrackerSort,
  type TrackerStatus,
} from '~/lib/tracker'
import { cn } from '~/lib/utils'
import { addToTracker, deleteTrackerItem, getTracker, getTrackerLibrary, updateTrackerItem } from '~/server/fns'

// Filters live in the address so a view (say, Needs attention) can be bookmarked. Defaults are left out.
type Search = { status?: TrackerStatus; kind?: TrackerKind; sort?: TrackerSort }

export const Route = createFileRoute('/tracker')({
  validateSearch: (s: Record<string, unknown>): Search => ({
    status: TRACKER_STATUSES.includes(s.status as TrackerStatus) ? (s.status as TrackerStatus) : undefined,
    kind: s.kind === 'movie' || s.kind === 'tv' ? s.kind : undefined,
    sort: s.sort === 'updated' ? 'updated' : undefined,
  }),
  loader: () => getTracker(),
  component: Tracker,
  errorComponent: ({ error }) => <Notice tone="bad">{(error as Error).message}</Notice>,
})

const BLANK: TrackerInput = { kind: 'movie', title: '', year: '', edition: '', format: '', status: 'to_rip', issue: '', notes: '', upc: '' }

/** Each status's colour: the dots in the filter, the row's status and the progress bar. */
const STATUS_DOT: Record<TrackerStatus, string> = {
  to_rip: 'bg-primary',
  attention: 'bg-amber-500',
  wanted: 'bg-violet-500',
  done: 'bg-success',
}

function Dot({ status, className }: { status: TrackerStatus; className?: string }) {
  return <span aria-hidden className={cn('inline-block size-2 shrink-0 rounded-full', STATUS_DOT[status], className)} />
}

function Tracker() {
  const items = Route.useLoaderData()
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const [q, setQ] = useState('')
  const status = search.status ?? 'all'
  const kind = search.kind ?? 'all'
  const sort = search.sort ?? 'title'
  const summary = useMemo(() => trackerSummary(items), [items])
  // The status buttons count what the search and type filter leave
  const counts = useMemo(() => trackerSummary(filterTracker(items, { status: 'all', kind, q })), [items, kind, q])
  const rows = useMemo(() => filterTracker(items, { status, kind, q }, sort), [items, status, kind, q, sort])
  const setSearch = (patch: Search) => void navigate({ search: (s) => ({ ...s, ...patch }), replace: true })
  // Read once per visit (scanning the NAS takes a moment); rows are matched against it here, so adding or
  // changing a title doesn't scan again
  const library = useAsync(() => getTrackerLibrary(), 'library')
  const inLibrary = useMemo(() => {
    if (library.loading) return () => null
    if (!library.data) return (): LibraryMatch => ({ state: 'unknown' })
    return libraryLookup(library.data)
  }, [library])
  const libraryProblems = library.error ? [library.error] : (library.data?.problems ?? [])

  return (
    <>
      <PageHeader
        title="Ripping tracker"
        icon={ListChecks}
        description="Your disc backlog: what's left to rip, what's done, what to buy, and rips that need another look. You keep this list by hand; saving a rip doesn't change it."
      />

      <div className="flex flex-col gap-4">
        {items.length > 0 && <Progress summary={summary} />}
        <AddPanel />
      </div>
      <datalist id="tracker-issues">
        {COMMON_ISSUES.map((i) => (
          <option key={i} value={i} />
        ))}
      </datalist>

      {items.length === 0 ? (
        <EmptyState icon={Disc3} title="Nothing on the list yet." className="mt-6">
          Add each disc you own as <strong>To rip</strong>, discs you'd like as <strong>Want to buy</strong>, and finished ones as <strong>Ripped</strong>.{' '}
          <strong>Several at once</strong> takes a pasted list, and <strong>Scan barcodes</strong> reads the barcodes on the cases with your phone's camera.
        </EmptyState>
      ) : (
        <div className="mt-8 flex flex-col gap-3">
          <Segmented
            label="Show"
            value={status}
            onChange={(s) => setSearch({ status: s === 'all' ? undefined : s })}
            className="self-start"
            options={[
              [
                'all',
                <>
                  All <Count n={counts.total} />
                </>,
              ],
              ...TRACKER_STATUSES.map(
                (s) =>
                  [
                    s,
                    <>
                      <Dot status={s} />
                      {STATUS_LABEL[s]} <Count n={counts.counts[s]} />
                    </>,
                  ] as const,
              ),
            ]}
          />
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-48 flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input type="search" aria-label="Search the list" placeholder="Search titles and notes" value={q} onChange={(e) => setQ(e.target.value)} className="bg-card pl-9" />
            </div>
            <label className="flex items-center gap-2 text-sm text-muted-foreground">
              Type
              <NativeSelect value={kind} onChange={(e) => setSearch({ kind: e.target.value === 'all' ? undefined : (e.target.value as TrackerKind) })} className="bg-card">
                <NativeSelectOption value="all">Movies and TV</NativeSelectOption>
                <NativeSelectOption value="movie">Movies</NativeSelectOption>
                <NativeSelectOption value="tv">TV</NativeSelectOption>
              </NativeSelect>
            </label>
            <label className="flex items-center gap-2 text-sm text-muted-foreground">
              Sort
              <NativeSelect value={sort} onChange={(e) => setSearch({ sort: e.target.value === 'updated' ? 'updated' : undefined })} className="bg-card">
                <NativeSelectOption value="title">Title</NativeSelectOption>
                <NativeSelectOption value="updated">Last changed</NativeSelectOption>
              </NativeSelect>
            </label>
            <Button variant="outline" onClick={() => downloadCsv(rows)} disabled={!rows.length} title="Download the rows shown below as a spreadsheet (CSV)">
              <Download />
              Export CSV
            </Button>
          </div>
          {libraryProblems.length > 0 && (
            <Notice tone="warn">
              Couldn't check what's in the library, so some rows show ?:
              <ul>
                {libraryProblems.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            </Notice>
          )}
          {rows.length === 0 ? (
            <EmptyState icon={Search} title="Nothing matches." />
          ) : (
            <div className="overflow-x-auto rounded-xl border bg-card shadow-xs">
              {/* Rows are plain <tr data-status><td><strong>: test/integration/tracker.test.ts reads them like that, so
                  they're styled from here */}
              <table
                className={cn(
                  'tracker w-full text-sm',
                  '[&_th]:h-10 [&_th]:px-3 [&_th]:text-left [&_th]:text-xs [&_th]:font-medium [&_th]:whitespace-nowrap [&_th]:text-muted-foreground',
                  '[&_thead_tr]:border-b [&_thead_tr]:bg-muted/40',
                  '[&_td]:px-3 [&_td]:py-2.5 [&_td]:align-top [&_tbody_tr]:border-b [&_tbody_tr:last-child]:border-0 [&_tbody_tr]:transition-colors [&_tbody_tr:hover]:bg-muted/40',
                  '[&_td_strong]:font-semibold',
                )}
              >
                <thead>
                  <tr>
                    <th>Title</th>
                    <th>Format</th>
                    <th>Status</th>
                    <th className="text-center!">In library</th>
                    <th>Needs attention / notes</th>
                    <th>Changed</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((item) => (
                    <TrackerRow key={item.id} item={item} library={inLibrary(item)} />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </>
  )
}

function Count({ n }: { n: number }) {
  return <span className="rounded-full bg-background/60 px-1.5 text-xs tabular-nums opacity-80">{n}</span>
}

function Progress({ summary }: { summary: ReturnType<typeof trackerSummary> }) {
  const { counts, owned, percentDone } = summary
  // The bar shows the discs on hand: ripped, needing attention, and still to rip
  const part = (n: number) => `${owned ? (n / owned) * 100 : 0}%`
  return (
    <section aria-label="Progress" className="flex flex-wrap items-center gap-x-6 gap-y-4 rounded-xl border bg-card p-5 shadow-xs">
      <div className="flex min-w-0 flex-1 basis-72 flex-col gap-2.5">
        <div className="flex items-baseline justify-between gap-4">
          <strong className="font-semibold">{owned ? `${counts.done} of ${owned} discs you own are ripped` : 'No discs on hand yet'}</strong>
          {owned > 0 && (
            <span className={cn('text-3xl font-semibold tracking-tight tabular-nums', percentDone === 100 && 'text-success')}>
              {percentDone}%
            </span>
          )}
        </div>
        <div
          className="flex h-2.5 overflow-hidden rounded-full bg-primary/15"
          role="progressbar"
          aria-label="Discs ripped"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percentDone}
        >
          <div className="h-full bg-success transition-[width] duration-500" style={{ width: part(counts.done) }} />
          <div className="h-full bg-amber-500 transition-[width] duration-500" style={{ width: part(counts.attention) }} />
        </div>
        <span className="text-sm text-muted-foreground">
          {counts.to_rip} left to rip · {counts.attention} {counts.attention === 1 ? 'needs' : 'need'} attention · {counts.wanted} to buy
        </span>
      </div>
    </section>
  )
}

const statusOptions = TRACKER_STATUSES.map((s) => (
  <NativeSelectOption key={s} value={s}>
    {STATUS_LABEL[s]}
  </NativeSelectOption>
))
const formatOptions = TRACKER_FORMATS.map((f) => (
  <NativeSelectOption key={f} value={f}>
    {f ? FORMAT_LABEL[f] : 'Not set'}
  </NativeSelectOption>
))

/** Type, title, year, season/edition, format, status and (for Needs attention) what's wrong. */
function Fields({ value, onChange, focus }: { value: TrackerInput; onChange: (v: TrackerInput) => void; focus?: 'title' | 'issue' }) {
  const set = (patch: Partial<TrackerInput>) => onChange({ ...value, ...patch })
  return (
    <>
      <Field label="Type">
        <NativeSelect value={value.kind} onChange={(e) => set({ kind: e.target.value as TrackerKind })}>
          <NativeSelectOption value="movie">Movie</NativeSelectOption>
          <NativeSelectOption value="tv">TV</NativeSelectOption>
        </NativeSelect>
      </Field>
      <Field label="Title" className="flex-[2_1_220px]">
        <Input value={value.title} onChange={(e) => set({ title: e.target.value })} required autoFocus={focus === 'title'} />
      </Field>
      <Field label="Year" className="w-24">
        <Input value={value.year} onChange={(e) => set({ year: e.target.value })} inputMode="numeric" placeholder="optional" />
      </Field>
      <Field label="Season or edition" className="flex-[1_1_150px]">
        <Input value={value.edition} onChange={(e) => set({ edition: e.target.value })} placeholder={value.kind === 'tv' ? 'Season 1' : 'optional'} />
      </Field>
      <Field label="Format">
        <NativeSelect value={value.format} onChange={(e) => set({ format: e.target.value as TrackerInput['format'] })}>
          {formatOptions}
        </NativeSelect>
      </Field>
      <Field label="Status">
        <NativeSelect value={value.status} onChange={(e) => set({ status: e.target.value as TrackerStatus })}>
          {statusOptions}
        </NativeSelect>
      </Field>
      {value.status === 'attention' && <IssueField value={value.issue} onChange={(issue) => set({ issue })} autoFocus={focus === 'issue'} />}
    </>
  )
}

/** What needs attention, with common problems offered (the list is the page's datalist). */
function IssueField({ value, onChange, autoFocus = false }: { value: string; onChange: (v: string) => void; autoFocus?: boolean }) {
  return (
    <Field label="What needs attention" className="flex-[2_1_240px]">
      <Input value={value} onChange={(e) => onChange(e.target.value)} list="tracker-issues" required autoFocus={autoFocus} placeholder="Bonus features not detected" />
    </Field>
  )
}

type AddMode = 'one' | 'many' | 'scan'
const ADD_MODES = [
  [
    'one',
    <>
      <Plus aria-hidden />
      One title
    </>,
  ],
  [
    'many',
    <>
      <ListPlus aria-hidden />
      Several at once
    </>,
  ],
  [
    'scan',
    <>
      <ScanBarcode aria-hidden />
      Scan barcodes
    </>,
  ],
] as const

/** Adding to the list: one title, a pasted list, or scanning the barcodes on the cases. */
function AddPanel() {
  const [mode, setMode] = useState<AddMode>('one')
  return (
    <Section aria-label="Add to the list" title="Add to the list" icon={Plus} actions={<Segmented label="How to add" size="sm" options={ADD_MODES} value={mode} onChange={setMode} />}>
      {mode === 'scan' ? <ScanPanel /> : <AddForm many={mode === 'many'} />}
    </Section>
  )
}

const fieldRow = 'flex flex-wrap items-end gap-3'

function AddForm({ many }: { many: boolean }) {
  const [form, setForm] = useState<TrackerInput>(BLANK)
  const [pasted, setPasted] = useState('')
  const [result, setResult] = useState<{ added: TrackerItem[]; skipped: { name: string; reason: string }[] } | null>(null)
  const { act, error, busy, setError } = useAction()
  const formRef = useRef<HTMLFormElement>(null)
  const pastedTitles = useMemo(() => parseBulkTitles(pasted), [pasted])
  // A message about the other way of adding doesn't belong under this one
  useEffect(() => {
    setResult(null)
    setError('')
  }, [many])

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setResult(null)
    const items = many ? pastedTitles.map((t) => ({ ...form, ...t, edition: '', notes: '' })) : [form]
    if (!items.length) return setError('Paste at least one title, one per line.')
    await act(async () => {
      const r = await addToTracker({ data: { items } })
      setResult(r)
      if (!r.added.length) return
      // Keep type, format and status for the next title
      setForm({ ...form, title: '', year: '', edition: '', issue: '', notes: '' })
      setPasted('')
      formRef.current?.querySelector<HTMLElement>('input, textarea')?.focus()
    })
  }

  return (
    <form className="flex flex-col gap-4" onSubmit={submit} ref={formRef}>
      {many ? (
        <>
          <Field label="Titles, one per line" hint={'"Title (Year)", just the title, or two columns (title, year) copied from a spreadsheet. Titles already on the list are skipped.'}>
            <Textarea rows={6} value={pasted} onChange={(e) => setPasted(e.target.value)} placeholder={'Heat (1995)\nThe Polar Express (2004)\nPaddington 2'} className="min-h-32 font-mono text-sm" />
          </Field>
          <div className={fieldRow}>
            <Field label="Type">
              <NativeSelect value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as TrackerKind })}>
                <NativeSelectOption value="movie">Movie</NativeSelectOption>
                <NativeSelectOption value="tv">TV</NativeSelectOption>
              </NativeSelect>
            </Field>
            <Field label="Format">
              <NativeSelect value={form.format} onChange={(e) => setForm({ ...form, format: e.target.value as TrackerInput['format'] })}>
                {formatOptions}
              </NativeSelect>
            </Field>
            <Field label="Status">
              <NativeSelect value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as TrackerStatus })}>
                {statusOptions}
              </NativeSelect>
            </Field>
            {form.status === 'attention' && <IssueField value={form.issue} onChange={(issue) => setForm({ ...form, issue })} />}
            <Button type="submit" disabled={busy || !pastedTitles.length}>
              <ListPlus />
              Add {pastedTitles.length || ''} {pastedTitles.length === 1 ? 'title' : 'titles'}
            </Button>
          </div>
        </>
      ) : (
        <>
          <div className={fieldRow}>
            <Fields value={form} onChange={setForm} />
          </div>
          <div className={fieldRow}>
            <Field label="Notes" className="flex-1 basis-60">
              <Input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="optional, e.g. steelbook, borrowed, disc 2 scratched" />
            </Field>
            <Button type="submit" disabled={busy || !form.title.trim()}>
              <Plus />
              Add
            </Button>
          </div>
        </>
      )}
      {error && <ErrorText role="alert">{error}</ErrorText>}
      {result && <AddResult result={result} />}
    </form>
  )
}

function AddResult({ result }: { result: { added: TrackerItem[]; skipped: { name: string; reason: string }[] } }) {
  const { added, skipped } = result
  return (
    <div role="status" className="flex flex-col gap-2">
      {added.length > 0 && (
        <div className="flex animate-in items-center gap-2 text-sm font-medium text-success fade-in slide-in-from-top-1">
          <Check className="size-4 animate-pop" aria-hidden />
          {added.length === 1 ? `Added ${displayName(added[0])}.` : `Added ${added.length} titles.`}
        </div>
      )}
      {skipped.length === 1 && !added.length && <Notice tone="warn">{skipped[0].reason}.</Notice>}
      {skipped.length > 0 && (added.length > 0 || skipped.length > 1) && (
        <Notice tone="warn">
          {skipped.length === 1 ? 'Skipped 1 title' : `Skipped ${skipped.length} titles`} already on the list:
          <ul>
            {skipped.map((s, i) => (
              <li key={i}>{s.reason}</li>
            ))}
          </ul>
        </Notice>
      )}
    </div>
  )
}

/** One row. `library` is whether the title is in the library: null while that's being checked. */
function TrackerRow({ item, library }: { item: TrackerItem; library: LibraryMatch | null }) {
  // The edit form, opened with any changes already picked (e.g. status Needs attention, which needs a reason first)
  const [editing, setEditing] = useState<Partial<TrackerInput> | null>(null)
  const [confirming, setConfirming] = useState(false)
  const { act, error, busy } = useAction()
  const name = displayName(item)

  if (editing) return <EditRow item={item} preset={editing} onClose={() => setEditing(null)} />
  return (
    <tr data-status={item.status}>
      <td>
        <strong>{item.title}</strong>
        {item.year && <span className="text-muted-foreground"> ({item.year})</span>}
        {item.kind === 'tv' && (
          <Badge variant="secondary" className="ml-2 align-text-bottom">
            TV
          </Badge>
        )}
        {item.edition && <div className="text-xs text-muted-foreground">{item.edition}</div>}
      </td>
      <td className="whitespace-nowrap">{FORMAT_LABEL[item.format]}</td>
      <td>
        <div className="relative w-fit">
          <Dot status={item.status} className="pointer-events-none absolute top-1/2 left-3 z-10 -translate-y-1/2" />
          <NativeSelect
            size="sm"
            aria-label={`Status of ${name}`}
            value={item.status}
            disabled={busy}
            className="w-40 pl-7"
            onChange={(e) => {
              const next = e.target.value as TrackerStatus
              if (next === 'attention') setEditing({ status: 'attention' })
              else void act(() => updateTrackerItem({ data: { id: item.id, changes: { status: next } } }))
            }}
          >
            {statusOptions}
          </NativeSelect>
        </div>
      </td>
      <td className="text-center">
        <InLibrary item={item} match={library} />
      </td>
      <td className="min-w-48">
        {item.status === 'attention' && <div className="issue">{item.issue}</div>}
        {item.notes && <div className="mt-1 whitespace-pre-wrap text-muted-foreground">{item.notes}</div>}
      </td>
      <td className="whitespace-nowrap text-muted-foreground tabular-nums" title={`Added ${item.createdAt.slice(0, 10)}`}>
        {item.updatedAt.slice(0, 10)}
      </td>
      <td>
        <div className="flex flex-nowrap justify-end gap-1">
          {confirming ? (
            <>
              <Button size="sm" variant="destructive" disabled={busy} onClick={() => act(() => deleteTrackerItem({ data: { id: item.id } }))} aria-label={`Yes, remove ${name}`}>
                Yes, remove
              </Button>
              <Button size="sm" variant="outline" onClick={() => setConfirming(false)}>
                Cancel
              </Button>
            </>
          ) : (
            <>
              <Button size="sm" variant="ghost" onClick={() => setEditing({})} aria-label={`Edit ${name}`}>
                <Pencil />
                Edit
              </Button>
              <Button size="sm" variant="ghost" className="text-destructive hover:bg-danger-soft hover:text-destructive" onClick={() => setConfirming(true)} aria-label={`Remove ${name}`}>
                <Trash2 />
                Remove
              </Button>
            </>
          )}
        </div>
        {error && (
          <ErrorText role="alert" className="mt-1 justify-end">
            {error}
          </ErrorText>
        )}
      </td>
    </tr>
  )
}

/** A check mark (linking to the title in the Library page) when it's in the library, ? when that couldn't be checked. */
function InLibrary({ item, match }: { item: TrackerItem; match: LibraryMatch | null }) {
  if (!match)
    return (
      <span className="text-muted-foreground" title="Checking the library…">
        …
      </span>
    )
  if (match.state === 'unknown')
    return (
      <span
        className="inline-flex size-6 items-center justify-center rounded-full bg-muted text-xs font-semibold text-muted-foreground"
        title="Couldn't check the library"
        aria-label="Couldn't check the library"
      >
        ?
      </span>
    )
  if (match.state === 'out') return null
  return (
    <Link
      to="/library"
      search={{ tab: item.kind === 'tv' ? 'tv' : 'movies', q: item.title }}
      className="inline-flex size-6 items-center justify-center rounded-full bg-success-soft text-sm font-bold text-success ring-1 ring-success/30 transition-transform hover:scale-110"
      title={`In the library: ${match.folder}`}
      aria-label={`In library: ${match.folder}`}
    >
      ✓
    </Link>
  )
}

function EditRow({ item, preset, onClose }: { item: TrackerItem; preset: Partial<TrackerInput>; onClose: () => void }) {
  const { id: _id, createdAt: _c, updatedAt: _u, ...fields } = item
  const [form, setForm] = useState<TrackerInput>({ ...fields, ...preset })
  const { act, error, busy } = useAction()
  return (
    <tr className="bg-accent/40">
      <td colSpan={7}>
        <form
          className="flex flex-col gap-3 py-1"
          aria-label={`Edit ${displayName(item)}`}
          onSubmit={async (e) => {
            e.preventDefault()
            if (await act(() => updateTrackerItem({ data: { id: item.id, changes: form } }))) onClose()
          }}
        >
          <div className={fieldRow}>
            <Fields value={form} onChange={setForm} focus={preset.status === 'attention' ? 'issue' : 'title'} />
          </div>
          <div className={fieldRow}>
            <Field label="Notes" className="flex-1 basis-60">
              <Input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
            </Field>
            <Button type="submit" disabled={busy || !form.title.trim()}>
              <Check />
              Save
            </Button>
            <Button type="button" variant="outline" onClick={onClose}>
              <X />
              Cancel
            </Button>
          </div>
          {error && <ErrorText role="alert">{error}</ErrorText>}
        </form>
      </td>
    </tr>
  )
}

function downloadCsv(items: TrackerItem[]) {
  // The byte-order mark makes Excel read accented titles correctly
  const blob = new Blob(['﻿', trackerCsv(items)], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `ripping-tracker-${new Date().toISOString().slice(0, 10)}.csv`
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
