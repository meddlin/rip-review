import { useEffect, useMemo, useState } from 'react'
import { Link, createFileRoute, useRouter } from '@tanstack/react-router'
import { WriteMeter } from '~/components/WriteMeter'
import { errorText, useElapsed, useGrowthRates } from '~/lib/hooks'
import { formatSize } from '~/lib/media'
import { PLATFORM_LABEL } from '~/lib/ps2'
import { deleteArmLeftover, getQueue } from '~/server/fns'
import { ExternalLink } from './__root'

export const Route = createFileRoute('/')({
  loader: () => getQueue(),
  component: Queue,
})

const KIND_LABEL = { movies: 'Movie', tv: 'TV', unidentified: 'Unidentified' } as const

function Queue() {
  const q = Route.useLoaderData()
  const { session } = Route.useRouteContext()
  const router = useRouter()
  useEffect(() => {
    const t = setInterval(() => void router.invalidate(), 5000)
    return () => clearInterval(t)
  }, [router])

  const readyVideos = q.videos.filter((v) => v.settled)
  const readyAlbums = q.albums.filter((a) => a.settled)
  const readyGames = q.games.filter((g) => g.settled)
  const arriving = [
    ...q.videos.filter((v) => !v.settled).map((v) => ({ key: `v:${v.id}`, title: v.name, badge: KIND_LABEL[v.kind], warn: v.kind === 'unidentified', activity: v })),
    ...q.albums.filter((a) => !a.settled).map((a) => ({ key: `a:${a.id}`, title: a.rel, badge: 'Music', warn: false, activity: a })),
    ...q.games.filter((g) => !g.settled).map((g) => ({ key: `g:${g.id}`, title: g.name, badge: PLATFORM_LABEL[g.platform], warn: g.platform !== 'ps2', activity: g })),
  ]
  const work = q.work.map((w) => ({ key: workKey(w.id), activity: w }))

  // Sizes from consecutive polls give the write speed; the countdown ticks every second in between
  const receivedAt = useMemo(() => Date.now(), [q])
  const elapsed = useElapsed(receivedAt)
  const sizes = useMemo(() => Object.fromEntries([...arriving, ...work].map((x) => [x.key, x.activity.size])), [q])
  const rates = useGrowthRates(sizes, receivedAt)

  return (
    <>
      <h1>Queue</h1>

      <h2>Ripping now</h2>
      {q.arm.error && <div className="banner warn">{q.arm.error}</div>}
      {!q.arm.error && q.arm.jobs.length === 0 && (
        <p className="muted">
          No disc is being ripped
          {q.armBusy && (q.work.every((w) => w.settled) ? ", but ARM's working folders aren't empty (see below)" : ' (but ARM is still processing files)')}.
        </p>
      )}
      <div className="grid">
        {q.arm.jobs.map((j) => (
          <div key={j.jobId} className="card">
            <div className="row">
              {j.posterUrl && <img className="poster" src={j.posterUrl} alt="" />}
              <div className="stack" style={{ gap: 2 }}>
                <span className="title">{j.title || j.label || 'Identifying…'} {j.year && `(${j.year})`}</span>
                <span className="muted">
                  {j.discType} · {j.videoType} · {j.status}
                </span>
                <span className="muted">Disc label: {j.label || '—'}</span>
              </div>
            </div>
            {j.duplicates.length > 0 && (
              <div className="banner warn">
                <strong>Possibly already ripped:</strong>
                <ul>
                  {j.duplicates.map((d) => (
                    <li key={d}>{d}</li>
                  ))}
                </ul>
                <ExternalLink port={session.config.armPort} label="Open this job in ARM to abandon it" path={`/jobdetail?job_id=${j.jobId}`} />
              </div>
            )}
          </div>
        ))}
      </div>

      {q.work.length > 0 && <ArmLeftovers items={q.work} armActive={q.arm.jobs.length > 0} rates={rates} elapsed={elapsed} />}

      <h2>Waiting for review</h2>
      {readyVideos.length + readyAlbums.length + readyGames.length + arriving.length === 0 && <p className="muted">Nothing to review.</p>}

      {arriving.length > 0 && (
        <>
          <h3>Still being written</h3>
          <p className="muted" style={{ marginTop: 0 }}>
            On the ripper's disk, not the NAS yet. Each rip is ready for review once nothing in it has changed for {Math.round(q.settleMs / 60_000)} minutes, and it
            stays here until you save or reject it.
          </p>
          <div className="grid">
            {arriving.map((a) => (
              <div key={a.key} className="card">
                <span className="title">{a.title}</span>
                <span className="row">
                  <span className={`badge ${a.warn ? 'warn' : ''}`}>{a.badge}</span>
                </span>
                <WriteMeter activity={a.activity} rate={rates[a.key] ?? null} quietMs={a.activity.quietMs + elapsed} settleMs={q.settleMs} />
              </div>
            ))}
          </div>
        </>
      )}

      {readyVideos.length > 0 && <h3>Movies and TV</h3>}
      <div className="grid">
        {readyVideos.map((v) => (
          <Link key={v.id} to="/video/$id" params={{ id: v.id }} className="card">
            <span className="title">{v.name}</span>
            <span className="row">
              <span className={`badge ${v.kind === 'unidentified' ? 'warn' : ''}`}>{KIND_LABEL[v.kind]}</span>
              <span className="muted">
                {v.videoCount} title(s) · {formatSize(v.size)}
              </span>
            </span>
          </Link>
        ))}
      </div>

      {readyAlbums.length > 0 && <h3>Music</h3>}
      <div className="grid">
        {readyAlbums.map((a) => (
          <Link key={a.id} to="/music/$id" params={{ id: a.id }} className="card">
            <span className="title">{a.rel}</span>
            <span className="muted">{a.trackCount} track(s)</span>
          </Link>
        ))}
      </div>

      {readyGames.length > 0 && <h3>Games</h3>}
      <div className="grid">
        {readyGames.map((g) => (
          <Link key={g.id} to="/game/$id" params={{ id: g.id }} className="card">
            <span className="title">{g.name}</span>
            <span className="row">
              <span className={`badge ${g.platform === 'ps2' ? '' : 'warn'}`}>{PLATFORM_LABEL[g.platform]}</span>
              <span className="muted">
                {g.serial ?? 'no serial'} · {formatSize(g.isoSize)}
              </span>
            </span>
          </Link>
        ))}
      </div>

      {q.rejectedCount > 0 && (
        <p className="muted" style={{ marginTop: '1.5rem' }}>
          <Link to="/rejected">{q.rejectedCount} rejected item(s)</Link> waiting to be deleted or restored.
        </p>
      )}
    </>
  )
}

type WorkItem = ReturnType<typeof Route.useLoaderData>['work'][number]

const workKey = (id: string) => `w:${id}`

function age(ms: number) {
  const min = Math.max(0, Math.round((Date.now() - ms) / 60_000))
  if (min < 60) return `${min} min`
  if (min < 48 * 60) return `${Math.round(min / 60)} h`
  return `${Math.round(min / 1440)} days`
}

/** What's in ARM's raw/transcode folders. A rip abandoned partway leaves its files here. */
function ArmLeftovers({ items, armActive, rates, elapsed }: { items: WorkItem[]; armActive: boolean; rates: Record<string, number | null>; elapsed: number }) {
  const router = useRouter()
  const [confirming, setConfirming] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<string | null>(null)
  const [error, setError] = useState('')
  const writing = items.some((i) => !i.settled)
  const remove = async (id: string) => {
    setError('')
    setDeleting(id)
    try {
      await deleteArmLeftover({ data: { id } })
      setConfirming(null)
      await router.invalidate()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setDeleting(null)
    }
  }
  return (
    <>
      <h3>In ARM's working folders</h3>
      <p className="muted">
        ARM rips into these folders, then moves the finished rip to staging. Anything left here while ARM is idle is usually from an abandoned or failed rip: delete it
        to free the space. {writing && 'Deleting is off while ARM is still writing here.'}
      </p>
      {error && <div className="banner bad">{error}</div>}
      <table>
        <tbody>
          {items.map((i) => (
            <tr key={i.id}>
              <td className="paths">
                {i.area}/{i.name}
              </td>
              <td className="num">{formatSize(i.size)}</td>
              {i.settled ? (
                <td className="num">
                  <span className="muted">unchanged for {age(i.modified)}</span>
                </td>
              ) : (
                <td>
                  <WriteMeter activity={i} rate={rates[workKey(i.id)] ?? null} quietMs={i.quietMs + elapsed} showTotal={false} />
                </td>
              )}
              <td>
                {confirming === i.id ? (
                  <div className="row">
                    <span className="error">
                      Delete permanently?{armActive && " ARM is working on a disc: make sure this isn't it."}
                    </span>
                    <button className="small danger" disabled={!!deleting || writing} onClick={() => remove(i.id)}>
                      {deleting === i.id ? 'Deleting…' : 'Yes, delete'}
                    </button>
                    <button className="small" disabled={!!deleting} onClick={() => setConfirming(null)}>
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button className="small danger" disabled={writing || !!deleting} title={writing ? 'ARM is still writing in its working folders' : undefined} onClick={() => setConfirming(i.id)}>
                    Delete
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  )
}
