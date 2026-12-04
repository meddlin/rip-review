import { useEffect } from 'react'
import { Link, createFileRoute, useRouter } from '@tanstack/react-router'
import { formatSize } from '~/lib/media'
import { getQueue } from '~/server/fns'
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
  const writing = q.videos.filter((v) => !v.settled).length + q.albums.filter((a) => !a.settled).length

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
      </div>

      <h2>
        Waiting for review {writing > 0 && <span className="badge">{writing} still being written</span>}
      </h2>
      {readyVideos.length + readyAlbums.length === 0 && <p className="muted">Nothing to review.</p>}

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
