import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link, createFileRoute } from '@tanstack/react-router'
import { ScanPanel } from '~/components/ScanPanel'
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
  errorComponent: ({ error }) => <div className="banner bad">{(error as Error).message}</div>,
})

const BLANK: TrackerInput = { kind: 'movie', title: '', year: '', edition: '', format: '', status: 'to_rip', issue: '', notes: '', upc: '' }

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
      <h1>Ripping tracker</h1>
      <p className="muted">
        Your disc backlog: what's left to rip, what's done, what to buy, and rips that need another look. You keep this list by hand; saving a rip
        doesn't change it.
      </p>

      {items.length > 0 && <Progress summary={summary} />}
      <AddPanel />
      <datalist id="tracker-issues">
        {COMMON_ISSUES.map((i) => (
          <option key={i} value={i} />
        ))}
      </datalist>

      {items.length === 0 ? (
        <p className="muted">
          Nothing on the list yet. Add each disc you own as <strong>To rip</strong>, discs you'd like as <strong>Want to buy</strong>, and finished ones as{' '}
          <strong>Ripped</strong>. <strong>Several at once</strong> takes a pasted list, and <strong>Scan barcodes</strong> reads the barcodes on the cases with
          your phone's camera.
        </p>
      ) : (
        <>
          <div className="row" role="group" aria-label="Show" style={{ margin: '1rem 0 0.5rem' }}>
            <StatusButton label="All" count={counts.total} pressed={status === 'all'} onClick={() => setSearch({ status: undefined })} />
            {TRACKER_STATUSES.map((s) => (
              <StatusButton key={s} label={STATUS_LABEL[s]} count={counts.counts[s]} pressed={status === s} onClick={() => setSearch({ status: s })} />
            ))}
          </div>
          <div className="row" style={{ marginBottom: '0.5rem' }}>
            <input type="search" aria-label="Search the list" placeholder="Search titles and notes" value={q} onChange={(e) => setQ(e.target.value)} style={{ flex: 1, minWidth: 200 }} />
            <label className="inline">
              Type
              <select value={kind} onChange={(e) => setSearch({ kind: e.target.value === 'all' ? undefined : (e.target.value as TrackerKind) })}>
                <option value="all">Movies and TV</option>
                <option value="movie">Movies</option>
                <option value="tv">TV</option>
              </select>
            </label>
            <label className="inline">
              Sort
              <select value={sort} onChange={(e) => setSearch({ sort: e.target.value === 'updated' ? 'updated' : undefined })}>
                <option value="title">Title</option>
                <option value="updated">Last changed</option>
              </select>
            </label>
            <button onClick={() => downloadCsv(rows)} disabled={!rows.length} title="Download the rows shown below as a spreadsheet (CSV)">
              Export CSV
            </button>
          </div>
          {libraryProblems.length > 0 && (
            <div className="banner warn">
              Couldn't check what's in the library, so some rows show ?:
              <ul>
                {libraryProblems.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            </div>
          )}
          {rows.length === 0 ? (
            <p className="muted">Nothing matches.</p>
          ) : (
            <div className="table-wrap">
              <table className="tracker">
                <thead>
                  <tr>
                    <th>Title</th>
                    <th>Format</th>
                    <th>Status</th>
                    <th className="in-library">In library</th>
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
        </>
      )}
    </>
  )
}

function StatusButton({ label, count, pressed, onClick }: { label: string; count: number; pressed: boolean; onClick: () => void }) {
  return (
    <button className={pressed ? 'primary' : ''} aria-pressed={pressed} onClick={onClick}>
      {label} <span className="count">{count}</span>
    </button>
  )
}

function Progress({ summary }: { summary: ReturnType<typeof trackerSummary> }) {
  const { counts, owned, percentDone } = summary
  return (
    <div className="panel stack" style={{ gap: '0.35rem' }}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <strong>
          {owned ? `${counts.done} of ${owned} discs you own are ripped` : 'No discs on hand yet'}
        </strong>
        {owned > 0 && <span className="muted">{percentDone}%</span>}
      </div>
      <div className="bar" role="progressbar" aria-label="Discs ripped" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percentDone}>
        <div style={{ width: `${percentDone}%` }} />
      </div>
      <span className="muted">
        {counts.to_rip} left to rip · {counts.attention} {counts.attention === 1 ? 'needs' : 'need'} attention · {counts.wanted} to buy
      </span>
    </div>
  )
}

/** Type, title, year, season/edition, format, status and (for Needs attention) what's wrong. */
function Fields({ value, onChange, focus }: { value: TrackerInput; onChange: (v: TrackerInput) => void; focus?: 'title' | 'issue' }) {
  const set = (patch: Partial<TrackerInput>) => onChange({ ...value, ...patch })
  return (
    <>
      <label>
        Type
        <select value={value.kind} onChange={(e) => set({ kind: e.target.value as TrackerKind })}>
          <option value="movie">Movie</option>
          <option value="tv">TV</option>
        </select>
      </label>
      <label style={{ flex: '2 1 220px' }}>
        Title
        <input value={value.title} onChange={(e) => set({ title: e.target.value })} required autoFocus={focus === 'title'} />
      </label>
      <label>
        Year
        <input value={value.year} onChange={(e) => set({ year: e.target.value })} size={6} inputMode="numeric" placeholder="optional" />
      </label>
      <label style={{ flex: '1 1 150px' }}>
        Season or edition
        <input value={value.edition} onChange={(e) => set({ edition: e.target.value })} placeholder={value.kind === 'tv' ? 'Season 1' : 'optional'} />
      </label>
      <label>
        Format
        <select value={value.format} onChange={(e) => set({ format: e.target.value as TrackerInput['format'] })}>
          {TRACKER_FORMATS.map((f) => (
            <option key={f} value={f}>
              {f ? FORMAT_LABEL[f] : 'Not set'}
            </option>
          ))}
        </select>
      </label>
      <label>
        Status
        <select value={value.status} onChange={(e) => set({ status: e.target.value as TrackerStatus })}>
          {TRACKER_STATUSES.map((s) => (
            <option key={s} value={s}>
              {STATUS_LABEL[s]}
            </option>
          ))}
        </select>
      </label>
      {value.status === 'attention' && <IssueField value={value.issue} onChange={(issue) => set({ issue })} autoFocus={focus === 'issue'} />}
    </>
  )
}

/** What needs attention, with common problems offered (the list is the page's datalist). */
function IssueField({ value, onChange, autoFocus = false }: { value: string; onChange: (v: string) => void; autoFocus?: boolean }) {
  return (
    <label style={{ flex: '2 1 240px' }}>
      What needs attention
      <input value={value} onChange={(e) => onChange(e.target.value)} list="tracker-issues" required autoFocus={autoFocus} placeholder="Bonus features not detected" />
    </label>
  )
}

type AddMode = 'one' | 'many' | 'scan'
const ADD_MODES: [AddMode, string][] = [
  ['one', 'One title'],
  ['many', 'Several at once'],
  ['scan', 'Scan barcodes'],
]

/** Adding to the list: one title, a pasted list, or scanning the barcodes on the cases. */
function AddPanel() {
  const [mode, setMode] = useState<AddMode>('one')
  return (
    <section className="panel stack" aria-labelledby="add-heading">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h2 id="add-heading" style={{ margin: 0 }}>
          Add to the list
        </h2>
        <div className="row" role="group" aria-label="How to add">
          {ADD_MODES.map(([m, label]) => (
            <button key={m} type="button" className={`small ${mode === m ? 'primary' : ''}`} aria-pressed={mode === m} onClick={() => setMode(m)}>
              {label}
            </button>
          ))}
        </div>
      </div>
      {mode === 'scan' ? <ScanPanel /> : <AddForm many={mode === 'many'} />}
    </section>
  )
}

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
    <form className="stack" onSubmit={submit} ref={formRef}>
      {many ? (
        <>
          <label>
            Titles, one per line
            <textarea
              rows={6}
              value={pasted}
              onChange={(e) => setPasted(e.target.value)}
              placeholder={'Heat (1995)\nThe Polar Express (2004)\nPaddington 2'}
            />
          </label>
          <span className="muted">
            "Title (Year)", just the title, or two columns (title, year) copied from a spreadsheet. Titles already on the list are skipped.
          </span>
          <div className="row" style={{ alignItems: 'flex-end' }}>
            <label>
              Type
              <select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as TrackerKind })}>
                <option value="movie">Movie</option>
                <option value="tv">TV</option>
              </select>
            </label>
            <label>
              Format
              <select value={form.format} onChange={(e) => setForm({ ...form, format: e.target.value as TrackerInput['format'] })}>
                {TRACKER_FORMATS.map((f) => (
                  <option key={f} value={f}>
                    {f ? FORMAT_LABEL[f] : 'Not set'}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Status
              <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as TrackerStatus })}>
                {TRACKER_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {STATUS_LABEL[s]}
                  </option>
                ))}
              </select>
            </label>
            {form.status === 'attention' && <IssueField value={form.issue} onChange={(issue) => setForm({ ...form, issue })} />}
            <button type="submit" className="primary" disabled={busy || !pastedTitles.length}>
              Add {pastedTitles.length || ''} {pastedTitles.length === 1 ? 'title' : 'titles'}
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="row" style={{ alignItems: 'flex-end' }}>
            <Fields value={form} onChange={setForm} />
          </div>
          <div className="row" style={{ alignItems: 'flex-end' }}>
            <label style={{ flex: 1 }}>
              Notes
              <input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="optional, e.g. steelbook, borrowed, disc 2 scratched" />
            </label>
            <button type="submit" className="primary" disabled={busy || !form.title.trim()}>
              Add
            </button>
          </div>
        </>
      )}
      {error && <div className="error" role="alert">{error}</div>}
      {result && <AddResult result={result} />}
    </form>
  )
}

function AddResult({ result }: { result: { added: TrackerItem[]; skipped: { name: string; reason: string }[] } }) {
  const { added, skipped } = result
  return (
    <div role="status">
      {added.length > 0 && <div className="ok">{added.length === 1 ? `Added ${displayName(added[0])}.` : `Added ${added.length} titles.`}</div>}
      {skipped.length === 1 && !added.length && <div className="banner warn" style={{ margin: '0.3rem 0 0' }}>{skipped[0].reason}.</div>}
      {skipped.length > 0 && (added.length > 0 || skipped.length > 1) && (
        <div className="banner warn" style={{ margin: '0.3rem 0 0' }}>
          {skipped.length === 1 ? 'Skipped 1 title' : `Skipped ${skipped.length} titles`} already on the list:
          <ul>
            {skipped.map((s, i) => (
              <li key={i}>{s.reason}</li>
            ))}
          </ul>
        </div>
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
        {item.year && <span className="muted"> ({item.year})</span>}
        {item.kind === 'tv' && <span className="badge" style={{ marginLeft: '0.4rem' }}>TV</span>}
        {item.edition && <div className="muted">{item.edition}</div>}
      </td>
      <td>{FORMAT_LABEL[item.format]}</td>
      <td>
        <select
          aria-label={`Status of ${name}`}
          value={item.status}
          disabled={busy}
          onChange={(e) => {
            const next = e.target.value as TrackerStatus
            if (next === 'attention') setEditing({ status: 'attention' })
            else void act(() => updateTrackerItem({ data: { id: item.id, changes: { status: next } } }))
          }}
        >
          {TRACKER_STATUSES.map((s) => (
            <option key={s} value={s}>
              {STATUS_LABEL[s]}
            </option>
          ))}
        </select>
      </td>
      <td className="in-library">
        <InLibrary item={item} match={library} />
      </td>
      <td>
        {item.status === 'attention' && <div className="issue">{item.issue}</div>}
        {item.notes && <div className="muted notes">{item.notes}</div>}
      </td>
      <td className="num muted" title={`Added ${item.createdAt.slice(0, 10)}`}>
        {item.updatedAt.slice(0, 10)}
      </td>
      <td>
        <div className="row" style={{ flexWrap: 'nowrap', justifyContent: 'flex-end' }}>
          {confirming ? (
            <>
              <button className="small danger" disabled={busy} onClick={() => act(() => deleteTrackerItem({ data: { id: item.id } }))} aria-label={`Yes, remove ${name}`}>
                Yes, remove
              </button>
              <button className="small" onClick={() => setConfirming(false)}>
                Cancel
              </button>
            </>
          ) : (
            <>
              <button className="small" onClick={() => setEditing({})} aria-label={`Edit ${name}`}>
                Edit
              </button>
              <button className="small danger" onClick={() => setConfirming(true)} aria-label={`Remove ${name}`}>
                Remove
              </button>
            </>
          )}
        </div>
        {error && <div className="error" role="alert">{error}</div>}
      </td>
    </tr>
  )
}

/** A check mark (linking to the title in the Library page) when it's in the library, ? when that couldn't be checked. */
function InLibrary({ item, match }: { item: TrackerItem; match: LibraryMatch | null }) {
  if (!match) return <span className="muted" title="Checking the library…">…</span>
  if (match.state === 'unknown') return <span className="muted" title="Couldn't check the library" aria-label="Couldn't check the library">?</span>
  if (match.state === 'out') return null
  return (
    <Link
      to="/library"
      search={{ tab: item.kind === 'tv' ? 'tv' : 'movies', q: item.title }}
      className="check"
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
    <tr>
      <td colSpan={7}>
        <form
          className="stack"
          aria-label={`Edit ${displayName(item)}`}
          onSubmit={async (e) => {
            e.preventDefault()
            if (await act(() => updateTrackerItem({ data: { id: item.id, changes: form } }))) onClose()
          }}
        >
          <div className="row" style={{ alignItems: 'flex-end' }}>
            <Fields value={form} onChange={setForm} focus={preset.status === 'attention' ? 'issue' : 'title'} />
          </div>
          <div className="row" style={{ alignItems: 'flex-end' }}>
            <label style={{ flex: 1 }}>
              Notes
              <input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
            </label>
            <button type="submit" className="primary" disabled={busy || !form.title.trim()}>
              Save
            </button>
            <button type="button" onClick={onClose}>
              Cancel
            </button>
          </div>
          {error && <div className="error" role="alert">{error}</div>}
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
