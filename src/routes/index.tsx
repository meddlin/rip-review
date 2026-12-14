import { useEffect, useMemo, useState } from 'react'
import { Link, createFileRoute, useRouter } from '@tanstack/react-router'
import { ChevronRight, CircleHelp, Disc3, Film, FolderClock, Gamepad2, Inbox, Music, PartyPopper, PenLine, Trash2, Tv, type LucideIcon } from 'lucide-react'
import { toast } from 'sonner'
import { EmptyState, ErrorText, Mono, Notice, PageHeader, Section, SectionHeading } from '~/components/app'
import { WriteMeter } from '~/components/WriteMeter'
import { Badge } from '~/components/ui/badge'
import { Button } from '~/components/ui/button'
import { errorText, useElapsed, useGrowthRates } from '~/lib/hooks'
import { formatSize } from '~/lib/media'
import { PLATFORM_LABEL } from '~/lib/ps2'
import { cn } from '~/lib/utils'
import { deleteArmLeftover, getQueue } from '~/server/fns'
import { ExternalLink } from './__root'

export const Route = createFileRoute('/')({
  loader: () => getQueue(),
  component: Queue,
})

const LOW_DISK_BYTES = 150e9 // room for about three Blu-ray rips

const KIND_LABEL = { movies: 'Movie', tv: 'TV', unidentified: 'Unidentified' } as const
const KIND_ICON: Record<keyof typeof KIND_LABEL | 'music', LucideIcon> = { movies: Film, tv: Tv, unidentified: CircleHelp, music: Music }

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
    ...q.videos.filter((v) => !v.settled).map((v) => ({ key: `v:${v.id}`, title: v.name, badge: KIND_LABEL[v.kind], icon: KIND_ICON[v.kind], warn: v.kind === 'unidentified', activity: v })),
    ...q.albums.filter((a) => !a.settled).map((a) => ({ key: `a:${a.id}`, title: a.rel, badge: 'Music', icon: Music, warn: false, activity: a })),
    ...q.games
      .filter((g) => !g.settled)
      .map((g) => ({ key: `g:${g.id}`, title: g.name, badge: PLATFORM_LABEL[g.platform], icon: Gamepad2, warn: g.platform !== 'ps2', activity: g })),
  ]
  const work = q.work.map((w) => ({ key: workKey(w.id), activity: w }))
  const readyCount = readyVideos.length + readyAlbums.length + readyGames.length

  // Sizes from consecutive polls give the write speed; the countdown ticks every second in between
  const receivedAt = useMemo(() => Date.now(), [q])
  const elapsed = useElapsed(receivedAt)
  const sizes = useMemo(() => Object.fromEntries([...arriving, ...work].map((x) => [x.key, x.activity.size])), [q])
  const rates = useGrowthRates(sizes, receivedAt)

  // A Blu-ray padded with decoy copies of the film can fill the disk; warn before ARM gets stuck
  const lowDisk = q.disk && (q.disk.free < LOW_DISK_BYTES || q.disk.free < q.disk.total * 0.15)
  // Settled files in raw/ while ARM is idle are a failed or abandoned rip: nothing will move them
  const abandoned = q.arm.jobs.length === 0 ? q.work.filter((w) => w.settled) : []
  const abandonedSize = abandoned.reduce((n, w) => n + w.size, 0)
  // Two jobs on one drive: the drive was seen as a new disc mid-rip (e.g. a USB reset)
  const sharedDrives = [...new Set(q.arm.jobs.map((j) => j.devpath).filter((d, i, all) => d && all.indexOf(d) !== i))]

  return (
    <>
      <PageHeader
        title="Queue"
        icon={Inbox}
        description="What ARM is ripping now, and the rips waiting for you to check before they go to the NAS."
        actions={
          <span className="inline-flex items-center gap-2 rounded-full border bg-card px-3 py-1 text-xs font-medium text-muted-foreground" title="This page refreshes every 5 seconds">
            <span className="relative flex size-2">
              <span className="absolute inline-flex size-full animate-ping rounded-full bg-success opacity-60 motion-reduce:hidden" />
              <span className="relative inline-flex size-2 rounded-full bg-success" />
            </span>
            Live
          </span>
        }
      />

      {lowDisk && q.disk && (
        <Notice tone={q.disk.free < LOW_DISK_BYTES / 3 ? 'bad' : 'warn'} title={`Only ${formatSize(q.disk.free)} free of ${formatSize(q.disk.total)} on the VM`} className="mb-4">
          A Blu-ray needs 30-50 GB, and some discs hold many full-length copies of the film. Save or reject rips waiting for review
          {abandoned.length > 0 && ", and delete what's left in ARM's working folders"} before the next disc.
        </Notice>
      )}
      {abandoned.length > 0 && (
        <Notice tone={abandonedSize > 20e9 ? 'bad' : 'warn'} title={`${formatSize(abandonedSize)} left in ARM's working folders`} className="mb-4">
          ARM isn't ripping, so {abandoned.map((w) => `${w.area}/${w.name}`).join(', ')} {abandoned.length === 1 ? 'is' : 'are'} from a rip that failed or was abandoned. ARM
          won't move or delete {abandoned.length === 1 ? 'it' : 'them'}: check the job's log in ARM, then delete {abandoned.length === 1 ? 'it' : 'them'} below.
        </Notice>
      )}
      <SectionHeading icon={Disc3}>Ripping now</SectionHeading>
      {q.arm.error && <Notice tone="warn">{q.arm.error}</Notice>}
      {sharedDrives.length > 0 && (
        <Notice tone="bad" title="ARM is running two jobs on one drive">
          ARM started another job on {sharedDrives.join(', ')} while one was already ripping. Abandon the newer job in ARM: two jobs read the same disc and both
          write to the VM's disk.
        </Notice>
      )}
      {!q.arm.error && q.arm.jobs.length === 0 && (
        <div className="flex items-center gap-3 rounded-xl border border-dashed bg-card/50 px-4 py-3 text-sm text-muted-foreground">
          <Disc3 className="size-5 shrink-0 opacity-60" />
          <p>
            No disc is being ripped
            {q.armBusy && (q.work.every((w) => w.settled) ? ", but ARM's working folders aren't empty (see below)" : ' (but ARM is still processing files)')}.
          </p>
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {q.arm.jobs.map((j) => (
          <div key={j.jobId} className="flex flex-col gap-3 rounded-xl border bg-card p-4 shadow-xs">
            <div className="flex gap-3.5">
              {j.posterUrl ? (
                <img className="h-24 w-16 shrink-0 rounded-md bg-muted object-cover shadow-sm" src={j.posterUrl} alt="" />
              ) : (
                <div className="flex h-24 w-16 shrink-0 items-center justify-center rounded-md bg-muted">
                  <Disc3 className="size-7 animate-spin text-muted-foreground [animation-duration:3s] motion-reduce:animate-none" />
                </div>
              )}
              <div className="flex min-w-0 flex-col gap-1.5">
                <span className="leading-snug font-semibold">
                  {j.title || j.label || 'Identifying…'} {j.year && <span className="font-normal text-muted-foreground">({j.year})</span>}
                </span>
                <div className="flex flex-wrap gap-1.5">
                  <Badge variant="secondary" className="gap-1.5">
                    <span className="size-1.5 animate-pulse rounded-full bg-primary motion-reduce:animate-none" />
                    {j.status}
                  </Badge>
                  {j.discType && <Badge variant="outline">{j.discType}</Badge>}
                  {j.videoType && <Badge variant="outline">{j.videoType}</Badge>}
                </div>
                <span className="text-xs text-muted-foreground">
                  Disc label: <Mono>{j.label || '—'}</Mono>
                </span>
              </div>
            </div>
            {j.duplicates.length > 0 && (
              <Notice tone="warn" title="Possibly already ripped">
                <ul>
                  {j.duplicates.map((d) => (
                    <li key={d}>{d}</li>
                  ))}
                </ul>
                <div className="mt-2">
                  <ExternalLink port={session.config.armPort} label="Open this job in ARM to abandon it" path={`/jobdetail?job_id=${j.jobId}`} className="text-current" />
                </div>
              </Notice>
            )}
          </div>
        ))}
      </div>

      {q.work.length > 0 && <ArmLeftovers items={q.work} armActive={q.arm.jobs.length > 0} rates={rates} elapsed={elapsed} />}

      <SectionHeading icon={Inbox} count={readyCount || undefined}>
        Waiting for review
      </SectionHeading>
      {readyCount + arriving.length === 0 && (
        <EmptyState icon={PartyPopper} title="All caught up">
          Nothing to review. Put a disc in the drive and ARM takes it from there; it shows up here once it's ripped.
        </EmptyState>
      )}

      {arriving.length > 0 && (
        <div className="mb-6">
          <div className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h3 className="flex items-center gap-2 font-semibold">
              <PenLine className="size-4 text-muted-foreground" />
              Still being written
            </h3>
            <p className="text-sm text-muted-foreground">
              On the ripper's disk, not the NAS yet. Each rip is ready for review once nothing in it has changed for {Math.round(q.settleMs / 60_000)} minutes, and
              it stays here until you save or reject it.
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {arriving.map((a) => (
              <div key={a.key} className="flex flex-col gap-3 rounded-xl border border-dashed bg-card p-4">
                <div className="flex items-start gap-3">
                  <KindTile icon={a.icon} muted />
                  <div className="flex min-w-0 flex-col gap-1">
                    <span className="leading-snug font-semibold break-words">{a.title}</span>
                    <KindBadge warn={a.warn}>{a.badge}</KindBadge>
                  </div>
                </div>
                <WriteMeter activity={a.activity} rate={rates[a.key] ?? null} quietMs={a.activity.quietMs + elapsed} settleMs={q.settleMs} />
              </div>
            ))}
          </div>
        </div>
      )}

      {readyVideos.length > 0 && (
        <h3 className="mb-3 flex items-center gap-2 font-semibold">
          <Film className="size-4 text-muted-foreground" />
          Movies and TV
        </h3>
      )}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {readyVideos.map((v) => (
          <ReviewCard key={v.id} to="/video/$id" id={v.id} icon={KIND_ICON[v.kind]} title={v.name}>
            <KindBadge warn={v.kind === 'unidentified'}>{KIND_LABEL[v.kind]}</KindBadge>
            <span>
              {v.videoCount} title{v.videoCount === 1 ? '' : 's'} · {formatSize(v.size)}
            </span>
          </ReviewCard>
        ))}
      </div>

      {readyAlbums.length > 0 && (
        <h3 className="mt-6 mb-3 flex items-center gap-2 font-semibold">
          <Music className="size-4 text-muted-foreground" />
          Music
        </h3>
      )}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {readyAlbums.map((a) => (
          <ReviewCard key={a.id} to="/music/$id" id={a.id} icon={Music} title={a.rel}>
            <span>
              {a.trackCount} track{a.trackCount === 1 ? '' : 's'}
            </span>
          </ReviewCard>
        ))}
      </div>

      {readyGames.length > 0 && (
        <h3 className="mt-6 mb-3 flex items-center gap-2 font-semibold">
          <Gamepad2 className="size-4 text-muted-foreground" />
          Games
        </h3>
      )}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {readyGames.map((g) => (
          <ReviewCard key={g.id} to="/game/$id" id={g.id} icon={Gamepad2} title={g.name}>
            <KindBadge warn={g.platform !== 'ps2'}>{PLATFORM_LABEL[g.platform]}</KindBadge>
            <span>
              {g.serial ?? 'no serial'} · {formatSize(g.isoSize)}
            </span>
          </ReviewCard>
        ))}
      </div>

      {q.rejectedCount > 0 && (
        <p className="mt-8 text-sm text-muted-foreground">
          <Link to="/rejected" className="font-medium text-primary hover:underline">
            {q.rejectedCount} rejected item(s)
          </Link>{' '}
          waiting to be deleted or restored.
        </p>
      )}
    </>
  )
}

function KindTile({ icon: Icon, muted = false }: { icon: LucideIcon; muted?: boolean }) {
  return (
    <span
      className={cn(
        'flex size-10 shrink-0 items-center justify-center rounded-lg transition-colors',
        muted ? 'bg-muted text-muted-foreground' : 'bg-accent text-accent-foreground group-hover:bg-primary group-hover:text-primary-foreground',
      )}
    >
      <Icon className="size-5" />
    </span>
  )
}

function KindBadge({ warn, children }: { warn: boolean; children: string }) {
  return (
    <Badge variant={warn ? 'outline' : 'secondary'} className={cn(warn && 'border-warning/30 bg-warning-soft text-warning')}>
      {children}
    </Badge>
  )
}

/** A rip ready for review: the whole card opens it. */
function ReviewCard({ to, id, icon, title, children }: { to: '/video/$id' | '/music/$id' | '/game/$id'; id: string; icon: LucideIcon; title: string; children: React.ReactNode }) {
  return (
    <Link
      to={to}
      params={{ id }}
      className="group flex items-center gap-3.5 rounded-xl border bg-card p-4 shadow-xs transition-all hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-md focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none motion-reduce:hover:translate-y-0"
    >
      <KindTile icon={icon} />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="leading-snug font-semibold break-words">{title}</span>
        <span className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">{children}</span>
      </div>
      <ChevronRight className="size-5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-primary" />
    </Link>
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
      toast.success('Deleted from ARM\'s working folders')
      await router.invalidate()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setDeleting(null)
    }
  }
  return (
    <Section
      className="mt-6"
      icon={FolderClock}
      title="In ARM's working folders"
      description={
        <>
          ARM rips into these folders, then moves the finished rip to staging. Anything left here while ARM is idle is usually from an abandoned or failed rip:
          delete it to free the space. {writing && 'Deleting is off while ARM is still writing here.'}
        </>
      }
      bodyClassName="p-0"
    >
      {error && <ErrorText className="px-5 pt-4">{error}</ErrorText>}
      <ul className="divide-y">
        {items.map((i) => (
          <li key={i.id} className="flex flex-wrap items-center gap-x-6 gap-y-2 px-5 py-3">
            <div className="min-w-0 flex-1 basis-60">
              <Mono>
                {i.area}/{i.name}
              </Mono>
              <div className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                {formatSize(i.size)}
                {i.settled && ` · unchanged for ${age(i.modified)}`}
              </div>
            </div>
            {!i.settled && (
              <div className="w-full max-w-sm min-w-56 flex-1">
                <WriteMeter activity={i} rate={rates[workKey(i.id)] ?? null} quietMs={i.quietMs + elapsed} showTotal={false} />
              </div>
            )}
            <div className="flex flex-wrap items-center justify-end gap-2">
              {confirming === i.id ? (
                <>
                  <span className="text-sm font-medium text-destructive">
                    Delete permanently?{armActive && " ARM is working on a disc: make sure this isn't it."}
                  </span>
                  <Button size="sm" variant="destructive" disabled={!!deleting || writing} onClick={() => remove(i.id)}>
                    {deleting === i.id ? 'Deleting…' : 'Yes, delete'}
                  </Button>
                  <Button size="sm" variant="outline" disabled={!!deleting} onClick={() => setConfirming(null)}>
                    Cancel
                  </Button>
                </>
              ) : (
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-destructive hover:bg-danger-soft hover:text-destructive"
                  disabled={writing || !!deleting}
                  title={writing ? 'ARM is still writing in its working folders' : undefined}
                  onClick={() => setConfirming(i.id)}
                >
                  <Trash2 />
                  Delete
                </Button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </Section>
  )
}
