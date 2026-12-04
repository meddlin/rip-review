import { useEffect, useMemo } from 'react'
import { Link, createFileRoute, useRouter } from '@tanstack/react-router'
import { WriteMeter } from '~/components/WriteMeter'
import { useElapsed, useGrowthRates } from '~/lib/hooks'
import { formatSize } from '~/lib/media'
import { getQueue } from '~/server/fns'
import { ExternalLink } from './__root'

export const Route = createFileRoute('/')({
  loader: () => getQueue(),
  component: Queue,
})

const KIND_LABEL = { movies: 'Movie', tv: 'TV', unidentified: 'Unidentified' } as const
const STAGE_LABEL: Record<string, string> = { raw: 'Ripping (MakeMKV)', transcode: 'Transcoding (HandBrake)' }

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
  const arriving = [
    ...q.videos.filter((v) => !v.settled).map((v) => ({ key: `v:${v.id}`, title: v.name, badge: KIND_LABEL[v.kind], warn: v.kind === 'unidentified', activity: v })),
    ...q.albums.filter((a) => !a.settled).map((a) => ({ key: `a:${a.id}`, title: a.rel, badge: 'Music', warn: false, activity: a })),
  ]
  const work = q.armWork.map((w) => ({ key: `w:${w.stage}/${w.name}`, activity: w }))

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
      {!q.arm.error && q.arm.jobs.length === 0 && <p className="muted">No disc is being ripped{q.armBusy ? ' (but ARM is still processing files)' : ''}.</p>}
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
        {work.map((w) => (
          <div key={w.key} className="card">
            <span className="title">{w.activity.name}</span>
            <span className="row">
              <span className="badge">{STAGE_LABEL[w.activity.stage] ?? w.activity.stage}</span>
            </span>
            <WriteMeter activity={w.activity} rate={rates[w.key] ?? null} quietMs={w.activity.quietMs + elapsed} />
          </div>
        ))}
      </div>

      <h2>Waiting for review</h2>
      {readyVideos.length + readyAlbums.length + arriving.length === 0 && <p className="muted">Nothing to review.</p>}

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

      {q.rejectedCount > 0 && (
        <p className="muted" style={{ marginTop: '1.5rem' }}>
          <Link to="/rejected">{q.rejectedCount} rejected item(s)</Link> waiting to be deleted or restored.
        </p>
      )}
    </>
  )
}
